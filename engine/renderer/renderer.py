#!/usr/bin/env python3
"""
Renderer - MQTT-controlled renderer for dual displays
Consolidates left and right displays into a single process
"""
import sys
import os

# Add project root to path for imports
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import colorsys
import math
import moderngl
import numpy as np
import time
import pygame
import paho.mqtt.client as mqtt
import json
import tempfile
from utils.mqtt_client import create_mqtt_client
from renderer.shader_compiler import (
    compile_shader,
    create_blend_shader,
    create_framebuffers,
    create_blit_shader,
)
from renderer.audio_capture import AudioCapture


class Renderer:
    """
    Shader renderer that handles both displays in a single process
    Controlled via MQTT for shader changes, uniform updates, and commands
    """

    def __init__(self):
        self.running = True

        # Load configuration
        from config.loader import ConfigLoader

        self.config_loader = ConfigLoader()
        display_config = self.config_loader.get_display_config()
        monitoring_config = self.config_loader.get_monitoring_config()
        transition_config = self.config_loader.get_transition_config()
        mqtt_config = self.config_loader.get_mqtt_config()

        # Display configuration
        self.display_width = display_config.width
        self.display_height = display_config.height
        self.left_x = display_config.left_x
        self.right_x = display_config.right_x
        self.display_y = display_config.y
        self.vsync = display_config.vsync

        # Total window size (both displays side by side)
        self.total_width = self.display_width * 2
        self.total_height = self.display_height

        # Single source of truth for transition duration (overridable via MQTT)
        self.transition_duration = transition_config.duration

        # Shader state for each display
        self.shaders = {
            "left": {
                "current": None,
                "current_name": None,  # Track shader name for status publishing
                "target": None,
                "target_name": None,
                "transition_start": None,
                "transition_duration": self.transition_duration,
                "pending": None,
                "queued": None,  # Queued shader waiting for current transition to finish
                "render_scale": 1.0,
                "pending_scale": None,
                "scale_changing": False,
                "scale_change_frame_count": 0,
                "uniforms": {},  # Custom uniforms for this display
                "uniform_transition_start": None,  # Smooth uniform-only transition
                "uniform_transition_duration": self.transition_duration,
                "uniforms_from": {},  # Snapshot at transition start
                "rainbow_uniforms": {},  # name -> {"type", "max"} for uniforms flagged rainbow: true
                "external_color_uniforms": {},  # name -> "primary"|"analogous", vec3 only
            },
            "right": {
                "current": None,
                "current_name": None,
                "target": None,
                "target_name": None,
                "transition_start": None,
                "transition_duration": self.transition_duration,
                "pending": None,
                "queued": None,  # Queued shader waiting for current transition to finish
                "render_scale": 1.0,
                "pending_scale": None,
                "scale_changing": False,
                "scale_change_frame_count": 0,
                "uniforms": {},
                "uniform_transition_start": None,
                "uniform_transition_duration": self.transition_duration,
                "uniforms_from": {},
                "rainbow_uniforms": {},
                "external_color_uniforms": {},
            },
        }

        # Blur configuration
        self.blur_enabled = transition_config.blur.enabled
        self.blur_strength = transition_config.blur.strength

        # Mirror mode: "auto" renders the shader once when both displays show the same thing
        # (same shader and settings, only mirrorX may differ) and copies it to the other display;
        # "off" always renders each display separately.
        self.mirror_setting = str(self.config_loader.config.get("display", {}).get("mirror_mode", "auto")).lower()
        self.mirror_active = None

        # Transition shader configuration
        self.transition_dir = os.path.join(os.getcwd(), "assets", "shaders", "transition")
        self.default_transition_shader = transition_config.shader
        self.current_transition_shader = None  # Set after OpenGL init

        # FPS monitoring
        self.fps_counter = 0
        self.fps_start_time = time.time()
        self.current_fps = 0.0
        self.fps_publish_interval = monitoring_config.fps_publish_interval
        self.fps_smoothing_frames = monitoring_config.fps_smoothing_frames
        self.monitoring_enabled = monitoring_config.enabled
        self.last_fps_publish = time.time()
        self.fps_history = []

        # OpenGL objects
        self.ctx = None
        self.fbos = {"left": [], "right": []}
        # Ping-pong previous-frame buffers, for shaders that declare a
        # `prevFrame` sampler2D uniform (e.g. shader-side damping/trails).
        self.feedback_fbos = {"left": [], "right": []}
        self.feedback_write_idx = {"left": 0, "right": 0}
        self.feedback_fallback_texture = None  # 1x1 black, used during transitions
        self.FEEDBACK_TEXTURE_UNIT = 15
        self.blend_program = None
        self.blend_vao = None
        self.blend_vbo = None
        self.blit_program = None
        self.blit_vao = None
        self.blit_vbo = None
        self.audio_texture = None

        # Image resources directory and GPU texture cache (filename -> moderngl.Texture)
        self.image_dir = os.path.join(os.getcwd(), "assets", "images")
        self.image_cache = {}

        # Video resources directory and shared decoder cache (path -> resource dict with refcount)
        self.video_dir = os.path.join(os.getcwd(), "assets", "video")
        self.video_cache = {}

        # Audio capture for FFT shaders
        audio_config = self.config_loader.config.get("audio_capture", {})
        self.audio_capture = AudioCapture(
            ref_level=audio_config.get("ref_level", 50.0),
            noise_filter=audio_config.get("noise_filter", True),
            auto_gain=audio_config.get("auto_gain", True),
            min_gain=audio_config.get("min_gain", 1.0),
            max_gain=audio_config.get("max_gain", 5.0),
            peak_attack=audio_config.get("peak_attack", 0.4),
            peak_release=audio_config.get("peak_release", 0.15),
            max_freq_hz=audio_config.get("max_freq_hz", 6000.0),
            band_edges_hz=audio_config.get("band_edges_hz", [150.0, 800.0]),
            noise_gate=audio_config.get("noise_gate", 0.02),
            max_peak_jump=audio_config.get("max_peak_jump", 0.5),
            smooth_factor=audio_config.get("smooth_factor", 0.3),
        )

        # MQTT
        self.mqtt_client = None

        # Command queue for thread-safe OpenGL operations
        from queue import Queue

        self.command_queue = Queue()

        # Performance optimization: track if executable or video is running
        self.exec_running = False
        self.video_running = False

        # Boop state (relayed from Teensy via MQTT), drives uniforms flagged rainbow: true
        self.boop_active = False
        self.rainbow_cycle_speed = 0.3  # full hue cycles per second
        self.rainbow_fade_duration = 0.5  # seconds to blend in/out on boop start/end
        self.boop_blend_from = 0.0  # blend value captured at the last boop edge
        self.boop_transition_start = None
        self.last_boop_start = None  # time.time() of the last boop start (for iBoopTime)
        # live proto status for shaders (iSensors / iSystem), -1 = unknown yet
        self.sensors = (-1.0, -1.0, -1.0, -1.0)   # head temperature C, humidity %, fan %, fan rpm (ESP32)
        self.system = (-1.0, -1.0, -1.0, -1.0)    # Pi CPU %, Pi temperature C, memory %, Pi fan %
        self.face = 0.0                            # current Teensy face (menu index), for iFace
        self.face_prev = 0.0                       # the face before it, for iFacePrev
        self.face_change_time = time.time()        # for iFaceTime

        # External color mode (relayed from ESP32/Teensy sensor via MQTT),
        # drives uniforms flagged externalColor: true / externalColorAnalogous: true
        self.external_color_mode = False
        self.external_color = None  # (r, g, b) 0.0-1.0, or None until first reading
        self.external_color_fade_duration = 0.5  # seconds to blend in/out on mode toggle
        self.external_color_blend_from = 0.0
        self.external_color_transition_start = None
        self.EXTERNAL_COLOR_ANALOGOUS_OFFSET = 1.0 / 12.0  # ~30 degrees, matches ESP32 firmware
        # New sensor readings arrive in steps (~every 0.5s) and would
        # otherwise make the uniform hard-cut between colors each time -
        # ease the hue itself toward each new reading instead.
        self.external_color_smooth_hue = None
        self.external_color_smooth_last_update = None
        self.EXTERNAL_COLOR_SMOOTH_TIME_CONSTANT = 0.3  # seconds

        # Shader directory and available shaders
        self.shader_dir = os.path.join(os.getcwd(), "assets", "shaders", "animations")
        self.available_shaders = []
        self.available_transition_shaders = []
        self.available_images = []
        self.shader_metadata = {}  # Store animation configs for each shader

        print("Renderer initialized")
        print(
            f"Display config: {self.display_width}x{self.display_height} @ ({self.left_x}, {self.right_x})"
        )

    def _mqtt_subscribe_all(self):
        """Subscribe to all MQTT topics (called on connect and reconnect)"""
        self.mqtt_client.subscribe("protogen/fins/renderer/set/shader/file")
        self.mqtt_client.subscribe("protogen/fins/renderer/set/shader/uniform")
        self.mqtt_client.subscribe("protogen/fins/renderer/set/shader/resource")
        self.mqtt_client.subscribe("protogen/fins/renderer/set/shader/transition")
        self.mqtt_client.subscribe("protogen/fins/renderer/status/transition")
        self.mqtt_client.subscribe("protogen/fins/renderer/set/audio_gain")
        self.mqtt_client.subscribe("protogen/fins/renderer/status/audio_gain")
        self.mqtt_client.subscribe("protogen/fins/renderer/set/audio_damping")
        self.mqtt_client.subscribe("protogen/fins/renderer/status/audio_damping")
        self.mqtt_client.subscribe("protogen/fins/renderer/config/reload")
        self.mqtt_client.subscribe("protogen/fins/config/reload")
        self.mqtt_client.subscribe("protogen/fins/launcher/status/exec")
        self.mqtt_client.subscribe("protogen/fins/launcher/status/video")
        self.mqtt_client.subscribe("protogen/visor/teensy/status/booped")
        # scene director: head + LED strips follow the shader of the active preset (scene_director.py)
        self.mqtt_client.subscribe("protogen/fins/launcher/status/presets")
        self.mqtt_client.subscribe("protogen/fins/choreo/active")      # choreography playing: palette paused
        self.mqtt_client.subscribe("protogen/fins/renderer/set/music_clock")   # the song's beats, during a show
        self.mqtt_client.subscribe("protogen/visor/teensy/menu/status/bright")
        if not getattr(self, "scene_director", None):
            from renderer.scene_director import SceneDirector
            self.scene_director = SceneDirector(self)
        # palette manager: one colour palette per preset for the head, the strips and the screen
        if not getattr(self, "palette_manager", None):
            from renderer.palette_manager import PaletteManager
            self.palette_manager = PaletteManager(self)
        # LED music mode - ON HOLD until a hardware update (see Shader-Propositions/leds/LISEZMOI.md)
        # self.mqtt_client.subscribe("protogen/visor/teensy/status/light")
        # if not getattr(self, "led_music", None):
        #     from renderer.led_music import LedMusicPublisher
        #     self.led_music = LedMusicPublisher(self)
        #     self.led_music.start()
        self.mqtt_client.subscribe("protogen/visor/esp/status/external_color_mode")
        self.mqtt_client.subscribe("protogen/visor/teensy/status/color")
        self.mqtt_client.subscribe("protogen/visor/esp/status/sensors")
        self.mqtt_client.subscribe("protogen/visor/teensy/menu/status/face")
        self.mqtt_client.subscribe("protogen/fins/systembridge/status/metrics")


    def _on_mqtt_connect(self, client, userdata, flags, reason_code, properties=None):
        """Handle MQTT (re)connection — re-subscribe to all topics"""
        print(f"[Renderer] MQTT connected (reason={reason_code}), subscribing to topics")
        self._mqtt_subscribe_all()

    def init_mqtt(self):
        """Initialize MQTT client for control and status"""
        try:
            self.mqtt_client = create_mqtt_client(self.config_loader)
            self.mqtt_client.on_connect = self._on_mqtt_connect
            self.mqtt_client.on_message = self.on_mqtt_message

            # Subscribe to control and status topics
            self._mqtt_subscribe_all()

            self.mqtt_client.loop_start()

            # Scan available shaders
            self.scan_shaders()

            # Publish initial status
            self.publish_shader_status()
            # Note: Uniform status will be published after default shader loads

            print("[Renderer] MQTT client initialized")
            print("[Renderer] Subscribed to:")
            print("  - protogen/fins/renderer/set/shader/file")
            print("  - protogen/fins/renderer/set/shader/uniform")
            print("  - protogen/fins/renderer/config/reload")
            print("  - protogen/fins/launcher/status/exec (performance optimization)")
            print("  - protogen/fins/launcher/status/video (performance optimization)")
            print(f"[Renderer] Found {len(self.available_shaders)} shaders")

        except Exception as e:
            print(f"[Renderer] Failed to initialize MQTT client: {e}")
            self.mqtt_client = None

    def on_mqtt_message(self, client, userdata, msg):
        """Handle incoming MQTT messages"""
        try:
            topic = msg.topic
            payload = msg.payload.decode("utf-8")

            if topic == "protogen/fins/renderer/set/shader/file":
                self.handle_shader_command(payload)
            elif topic == "protogen/fins/renderer/set/shader/uniform":
                self.handle_uniform_command(payload)
            elif topic == "protogen/fins/renderer/set/shader/resource":
                self.handle_resource_command(payload)
            elif topic == "protogen/fins/renderer/set/shader/transition":
                self.handle_transition_config(payload)
            elif topic == "protogen/fins/renderer/status/transition":
                self._apply_transition_config(payload)
            elif topic == "protogen/fins/renderer/set/audio_gain":
                self.handle_audio_gain_config(payload)
            elif topic == "protogen/fins/renderer/status/audio_gain":
                self._apply_audio_gain_config(payload)
            elif topic == "protogen/fins/renderer/set/audio_damping":
                self.handle_audio_damping_config(payload)
            elif topic == "protogen/fins/renderer/status/audio_damping":
                self._apply_audio_damping_config(payload)
            elif topic in ("protogen/fins/renderer/config/reload", "protogen/fins/config/reload"):
                self.handle_control_command("reload_config")
            elif topic == "protogen/fins/launcher/status/exec":
                self.handle_exec_status(payload)
            elif topic == "protogen/fins/launcher/status/video":
                self.handle_video_status(payload)
            elif topic == "protogen/visor/teensy/menu/status/face":
                f = float(json.loads(payload).get("value", 0))
                if f != self.face:
                    self.face_prev = self.face
                    self.face = f
                    self.face_change_time = time.time()
            elif topic == "protogen/visor/esp/status/sensors":
                d = json.loads(payload)
                self.sensors = (float(d.get("temperature", -1)), float(d.get("humidity", -1)),
                                float(d.get("fan", -1)), float(d.get("rpm", -1)))
            elif topic == "protogen/fins/systembridge/status/metrics":
                d = json.loads(payload)
                self.system = (float(d.get("cpu_percent", -1)), float(d.get("temperature", -1)),
                               float(d.get("memory_percent", -1)), float(d.get("fan_percent", -1)))
            # LED music mode - ON HOLD: stage light readings for led_music.py
            # elif topic == "protogen/visor/teensy/status/light":
            #     if getattr(self, "led_music", None):
            #         self.led_music.on_light(payload)
            elif topic == "protogen/visor/teensy/menu/status/bright":
                if getattr(self, "scene_director", None):
                    self.scene_director.on_bright(payload)
            elif topic == "protogen/fins/renderer/set/music_clock":
                self.handle_music_clock(payload)
            elif topic == "protogen/fins/choreo/active":
                if getattr(self, "palette_manager", None):
                    self.palette_manager.on_choreo(payload)
            elif topic == "protogen/fins/launcher/status/presets":
                if getattr(self, "scene_director", None):
                    self.scene_director.on_presets(payload)
                if getattr(self, "palette_manager", None):
                    self.palette_manager.on_presets(payload)
            elif topic == "protogen/visor/teensy/status/booped":
                new_active = payload.strip() == "1"
                if new_active != self.boop_active:
                    self.boop_blend_from = self._current_boop_blend()
                    self.boop_transition_start = time.time()
                    self.boop_active = new_active
                    if new_active:
                        # debounce: the sensor flickers (1 0 1) when the hand moves or leaves; a boop that
                        # comes back less than 0.6 s after the previous one ended is the same boop, so shaders
                        # do not restart their boop sequence (iBoopTime keeps counting)
                        ended = getattr(self, "last_boop_end", None)
                        if ended is None or self.last_boop_start is None or self.boop_transition_start - ended > 0.6:
                            self.last_boop_start = self.boop_transition_start
                    else:
                        self.last_boop_end = self.boop_transition_start
            elif topic == "protogen/visor/esp/status/external_color_mode":
                new_active = payload.strip() in ("1", "true")
                if new_active != self.external_color_mode:
                    self.external_color_blend_from = self._current_external_color_blend()
                    self.external_color_transition_start = time.time()
                    self.external_color_mode = new_active
            elif topic == "protogen/visor/teensy/status/color":
                if getattr(self, "palette_manager", None):
                    self.palette_manager.on_sensor(payload)
                data = json.loads(payload)
                self.external_color = (data["r"], data["g"], data["b"])

        except Exception as e:
            print(f"[Renderer] Error handling MQTT message: {e}")
            import traceback

            traceback.print_exc()

    def handle_exec_status(self, payload: str):
        """Handle launcher exec status updates for performance optimization"""
        try:
            data = json.loads(payload)
            # Check if any executable is running
            self.exec_running = data.get("running") is not None and data.get("running") != ""

            if self.exec_running:
                print(f"[Renderer] Executable running: {data.get('running')} - Skipping shader rendering for performance")
            else:
                print("[Renderer] No executable running - Resuming shader rendering")

        except Exception as e:
            print(f"[Renderer] Error handling exec status: {e}")

    def handle_video_status(self, payload: str):
        """Handle launcher video status updates for performance optimization"""
        try:
            data = json.loads(payload)
            # Check if any video is playing
            self.video_running = data.get("playing") is not None and data.get("playing") != ""

            if self.video_running:
                print(f"[Renderer] Video playing: {data.get('playing')} - Skipping shader rendering for performance")
            else:
                print("[Renderer] No video playing - Resuming shader rendering")

        except Exception as e:
            print(f"[Renderer] Error handling video status: {e}")

    def handle_transition_config(self, payload: str):
        """Handle transition config update from MQTT (duration + shader)"""
        try:
            data = json.loads(payload)
            if "duration" in data:
                self.transition_duration = float(data["duration"])
                print(f"[Renderer] Transition duration set to {self.transition_duration}s")
            if "shader" in data:
                self.default_transition_shader = data["shader"]
                print(f"[Renderer] Transition shader set to {self.default_transition_shader}")
            if self.mqtt_client:
                status = json.dumps({
                    "duration": self.transition_duration,
                    "shader": self.default_transition_shader
                })
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/transition", status, retain=True
                )
        except Exception as e:
            print(f"[Renderer] Error handling transition config: {e}")

    def _apply_transition_config(self, payload: str):
        """Apply retained transition config on startup (no republish to avoid loops)"""
        try:
            data = json.loads(payload)
            if "duration" in data:
                self.transition_duration = float(data["duration"])
                print(f"[Renderer] Transition duration restored to {self.transition_duration}s")
            if "shader" in data:
                self.default_transition_shader = data["shader"]
                print(f"[Renderer] Transition shader restored to {self.default_transition_shader}")
        except Exception as e:
            print(f"[Renderer] Error applying transition config: {e}")

    def handle_audio_gain_config(self, payload: str):
        """Handle live audio gain update from MQTT (min_gain - the fixed
        gain when auto_gain is off, and the floor when it's on). Lets the
        gain be tuned on-site (e.g. a loud venue needs far less than a
        quiet room) without editing config.yaml or restarting."""
        try:
            data = json.loads(payload)
            if "gain" in data:
                gain = float(data["gain"])
                self.audio_capture._min_gain = gain
                print(f"[Renderer] Audio gain set to {gain}")
            if self.mqtt_client:
                status = json.dumps({"gain": self.audio_capture._min_gain})
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/audio_gain", status, retain=True
                )
        except Exception as e:
            print(f"[Renderer] Error handling audio gain config: {e}")

    def _apply_audio_gain_config(self, payload: str):
        """Apply retained audio gain config on startup (no republish to avoid loops)"""
        try:
            data = json.loads(payload)
            if "gain" in data:
                self.audio_capture._min_gain = float(data["gain"])
                print(f"[Renderer] Audio gain restored to {self.audio_capture._min_gain}")
        except Exception as e:
            print(f"[Renderer] Error applying audio gain config: {e}")

    def handle_audio_damping_config(self, payload: str):
        """Handle live audio damping update from MQTT (smooth_factor - how
        much each frame's FFT data is blended with the previous frame's,
        0=instant/jumpy, close to 1=heavily damped/laggy). This is what
        actually controls how "damped" bar movement looks, live-tunable
        without editing config.yaml or restarting."""
        try:
            data = json.loads(payload)
            if "damping" in data:
                damping = float(data["damping"])
                self.audio_capture._smooth_factor = damping
                print(f"[Renderer] Audio damping set to {damping}")
            if self.mqtt_client:
                status = json.dumps({"damping": self.audio_capture._smooth_factor})
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/audio_damping", status, retain=True
                )
        except Exception as e:
            print(f"[Renderer] Error handling audio damping config: {e}")

    def _apply_audio_damping_config(self, payload: str):
        """Apply retained audio damping config on startup (no republish to avoid loops)"""
        try:
            data = json.loads(payload)
            if "damping" in data:
                self.audio_capture._smooth_factor = float(data["damping"])
                print(f"[Renderer] Audio damping restored to {self.audio_capture._smooth_factor}")
        except Exception as e:
            print(f"[Renderer] Error applying audio damping config: {e}")

    def _pick_transition(self, from_name, to_name):
        """Transition graph (config.yaml 'transition_graph'): which transition (and duration) to use from one
        animation to another. Order: exact pair "from>to", then a 'special' animation (same transition in and
        out), then the loop's own transition when both are in the same loop, then 'between'. None = no rule."""
        g = self.config_loader.config.get("transition_graph") or {}
        if not g.get("enabled", True) or not from_name or from_name == to_name:
            return None
        rule = (g.get("pairs") or {}).get(f"{from_name}>{to_name}")
        if rule:
            return rule
        special = g.get("special") or {}
        if to_name in special:
            return special[to_name]
        if from_name in special:
            return special[from_name]
        loops = g.get("loops") or {}
        def loop_of(name):
            for loop_name, loop in loops.items():
                if name in (loop.get("members") or []):
                    return loop_name
            return None
        lf, lt = loop_of(from_name), loop_of(to_name)
        if lf is not None and lf == lt:
            return loops[lf]
        rule = (g.get("loop_pairs") or {}).get(f"{lf}>{lt}")
        if rule:
            return rule
        return g.get("between")

    def _hex_anchor(self, name):
        """Where an animation draws its main hexagon: (x, y, circumradius, rotation) in screen units centred on
        the middle (screen radius 0.5), rotation 0 = pointy top. Lets a transition morph one hexagon into the next."""
        g = self.config_loader.config.get("transition_graph") or {}
        a = (g.get("anchors") or {}).get(name) or g.get("anchor_default") or [0.0, 0.0, 0.15, 0.0]
        try:
            return tuple(float(v) for v in (list(a) + [0.0, 0.0, 0.15, 0.0][len(a):])[:4])
        except (TypeError, ValueError):
            return (0.0, 0.0, 0.15, 0.0)

    def handle_shader_command(self, payload: str):
        """Handle shader change command (queues for main thread)

        Format: JSON {"display": "left"|"right"|"both", "name": "stars", "transition_shader"?, "transition_duration"?}
        transition_shader imposes the transition (the graph is skipped); transition_duration (seconds, 0 = a clean
        cut) imposes the duration of this one transition (2026-12-04, for the shows: the choreo player).
        """
        try:
            data = json.loads(payload)
            display = data["display"]
            anim_name = data["name"]

            # Get animation metadata from config
            if anim_name not in self.shader_metadata:
                print(f"[Renderer] Animation '{anim_name}' not found in config")
                return

            metadata = self.shader_metadata[anim_name]

            # Get transition duration
            duration = self.transition_duration

            # Get render scale from config or data
            scale = data.get("scale", metadata.get("render_scale", 1.0))

            # Load shader files for left and/or right displays
            if display == "both":
                displays_to_load = ["left", "right"]
            else:
                displays_to_load = [display]

            # Check if the same shader files are already running (skip recompile)
            same_shader = all(
                self.shaders[d]["current"] is not None
                and self.shaders[d]["transition_start"] is None
                and self.shaders[d]["current_name"] is not None
                and self.shaders[d]["current_name"] in self.shader_metadata
                and self.shader_metadata[self.shaders[d]["current_name"]].get(f"{d}_shader")
                    == metadata.get(f"{d}_shader")
                and self.shaders[d]["render_scale"] == scale
                for d in displays_to_load
            )

            if same_shader:
                # Same shader files — smooth uniform transition only
                print(f"[Renderer] Same shader for '{anim_name}', transitioning uniforms only")
                for disp in displays_to_load:
                    state = self.shaders[disp]
                    if state["current"] is not None:
                        state["current"].pop("frozen_uniforms", None)
                    # Snapshot current values (resolve any in-progress transition)
                    state["uniforms_from"] = self._resolve_uniform_transition(state)
                    state["uniform_transition_start"] = time.time()
                    state["uniform_transition_duration"] = self.transition_duration
                    state["current_name"] = anim_name

                # Apply new default uniforms (these become the transition targets)
                uniforms = metadata.get("uniforms", {})
                rainbow_phases = metadata.get("rainbow_phases", {})
                for uniform_name, uniform_config in uniforms.items():
                    phase = rainbow_phases.get(uniform_name, 0.0)
                    if isinstance(uniform_config, dict) and (
                        "left" in uniform_config or "right" in uniform_config
                    ):
                        for disp in displays_to_load:
                            if disp in uniform_config:
                                self._apply_uniform(
                                    disp, uniform_name, uniform_config[disp], phase
                                )
                    else:
                        for disp in displays_to_load:
                            self._apply_uniform(disp, uniform_name, uniform_config, phase)

                self.publish_shader_status()
                self.publish_uniform_status()
                self.publish_resource_status()
                return

            # Queue transition shader change if needed (processed before shader load).
            # Checked once per command (not per display) so a "both" display change
            # doesn't queue — and recompile — the same transition shader twice.
            # transition graph: chosen from where we come from and where we go (an explicit request still wins)
            from_name = self.shaders["right"]["target_name"] or self.shaders["right"]["current_name"]
            rule = None if data.get("transition_shader") else self._pick_transition(from_name, anim_name)
            self.transition_anchors = (self._hex_anchor(from_name), self._hex_anchor(anim_name))
            if rule:
                print(f"[Renderer] Transition graph: {from_name} -> {anim_name}: {rule.get('transition')} ({rule.get('duration', duration)} s)")
                if rule.get("duration"):
                    duration = float(rule["duration"])
            # a show (choreo player) can impose this one transition's duration, in seconds; 0 = a clean cut
            if data.get("transition_duration") is not None:
                try:
                    duration = max(0.001, float(data["transition_duration"]))
                except (TypeError, ValueError):
                    pass
            t_shader = data.get("transition_shader") or (rule or {}).get("transition") or metadata.get("transition_shader") or self.default_transition_shader
            if t_shader != self.current_transition_shader:
                self.command_queue.put(("transition_shader", t_shader))

            for disp in displays_to_load:
                shader_file = metadata.get(f"{disp}_shader")
                if not shader_file:
                    print(f"[Renderer] No {disp} shader defined for '{anim_name}'")
                    continue

                shader_path = os.path.join(self.shader_dir, shader_file)
                if not os.path.exists(shader_path):
                    print(f"[Renderer] Shader file not found: {shader_path}")
                    continue

                with open(shader_path, "r") as f:
                    shader_source = f.read()

                # Queue shader load command
                resources = metadata.get("resources", {})
                self.command_queue.put(
                    ("shader", disp, shader_source, duration, scale, anim_name, resources)
                )
                print(f"[Renderer] Loaded shader '{shader_file}' for {disp}")

            # The shaders on screen keep their own uniforms until they leave: without this, the outgoing
            # shader is drawn with the incoming animation's colours/speed (shared names such as speed,
            # hexColor...) from now until the end of the transition, which shows as a jump before it starts.
            for disp in displays_to_load:
                self._freeze_uniforms(disp)

            # Apply default uniforms from config
            uniforms = metadata.get("uniforms", {})
            rainbow_phases = metadata.get("rainbow_phases", {})
            for uniform_name, uniform_config in uniforms.items():
                phase = rainbow_phases.get(uniform_name, 0.0)
                # Check if per-display or both
                if isinstance(uniform_config, dict) and (
                    "left" in uniform_config or "right" in uniform_config
                ):
                    # Per-display uniforms
                    for disp in displays_to_load:
                        if disp in uniform_config:
                            self._apply_uniform(
                                disp, uniform_name, uniform_config[disp], phase
                            )
                else:
                    # Both displays
                    for disp in displays_to_load:
                        self._apply_uniform(disp, uniform_name, uniform_config, phase)

            # Note: Status will be published when shader transition completes

        except Exception as e:
            print(f"[Renderer] Error handling shader command: {e}")
            import traceback

            traceback.print_exc()

    def _load_image_texture(self, file: str):
        """Load (or reuse from cache) a GPU texture for an image file in assets/images.

        Returns the moderngl.Texture, or None if the file is missing/invalid.
        """
        if file in self.image_cache:
            return self.image_cache[file]

        from PIL import Image
        import numpy as np

        path = os.path.join(self.image_dir, file)
        if not os.path.exists(path):
            print(f"[Renderer] Image not found: {path}")
            return None
        try:
            img = Image.open(path).convert("RGBA")
            img = img.transpose(Image.FLIP_TOP_BOTTOM)
            data = np.frombuffer(img.tobytes(), dtype=np.uint8)
            tex = self.ctx.texture(img.size, 4, data)
            tex.filter = (moderngl.LINEAR, moderngl.LINEAR)
            self.image_cache[file] = tex
            print(f"[Renderer] Loaded image texture '{file}' ({img.size[0]}x{img.size[1]})")
            return tex
        except Exception as e:
            print(f"[Renderer] Failed to load image '{file}': {e}")
            return None

    def _load_resources(self, resources_config: dict) -> dict:
        """Load GPU resources declared in a shader's resources config.

        Allocates texture units starting at 2 (0 and 1 are reserved for transition FBOs).
        Returns {uniform_name: {"type": str, "unit": int, "texture": moderngl.Texture|None}}
        Image textures are cached by filename — loading the same file twice reuses the GPU texture.
        Video resources are not cached — each load gets its own VideoCapture at frame 0.
        Supported types: "audio", "image", "video"
        """
        loaded = {}
        unit = 2
        for uniform_name, res in resources_config.items():
            res_type = res.get("type")
            if res_type == "audio":
                loaded[uniform_name] = {"type": "audio", "unit": unit, "texture": None}
                unit += 1
            elif res_type == "image":
                file = res.get("file")
                if not file:
                    print(f"[Renderer] Resource '{uniform_name}' missing 'file' field")
                    continue
                tex = self._load_image_texture(file)
                if tex is None:
                    continue
                loaded[uniform_name] = {"type": "image", "unit": unit, "texture": tex, "file": file}
                unit += 1
            elif res_type == "video":
                file = res.get("file")
                if not file:
                    print(f"[Renderer] Resource '{uniform_name}' missing 'file' field")
                    continue
                path = os.path.join(self.video_dir, file)
                if not os.path.exists(path):
                    print(f"[Renderer] Video not found: {path}")
                    continue
                try:
                    if path in self.video_cache:
                        cached = self.video_cache[path]
                        cached["refcount"] += 1
                        loaded[uniform_name] = {"type": "video", "unit": unit, "cache_key": path, **{k: cached[k] for k in ("texture", "frames", "container", "spf", "last_decode", "size")}}
                        print(f"[Renderer] Reused cached video '{file}' -> uniform '{uniform_name}' at unit {unit}")
                    else:
                        import av
                        container = av.open(path)
                        stream = next(s for s in container.streams if s.type == "video")
                        w, h = stream.width, stream.height
                        fps = float(stream.average_rate) if stream.average_rate else 30.0
                        tex = self.ctx.texture((w, h), 4)
                        tex.filter = (moderngl.LINEAR, moderngl.LINEAR)
                        frames = container.decode(video=0)
                        entry = {
                            "refcount": 1, "texture": tex, "container": container,
                            "frames": frames, "spf": 1.0 / fps, "last_decode": 0.0, "size": (w, h)
                        }
                        self.video_cache[path] = entry
                        loaded[uniform_name] = {"type": "video", "unit": unit, "cache_key": path, **{k: entry[k] for k in ("texture", "frames", "container", "spf", "last_decode", "size")}}
                        print(f"[Renderer] Loaded video '{file}' ({w}x{h}) @ {fps:.1f}fps -> uniform '{uniform_name}' at unit {unit}")
                    unit += 1
                except Exception as e:
                    print(f"[Renderer] Failed to load video '{file}' for '{uniform_name}': {e}")
            else:
                print(f"[Renderer] Unknown resource type '{res_type}' for '{uniform_name}'")
        return loaded

    def _release_shader_resources(self, shader_obj):
        """Release video captures owned by this shader. Image textures are owned by the cache."""
        if not shader_obj:
            return
        for res in shader_obj.get("resources", {}).values():
            if res.get("type") == "video":
                key = res.get("cache_key")
                if key and key in self.video_cache:
                    self.video_cache[key]["refcount"] -= 1
                    if self.video_cache[key]["refcount"] <= 0:
                        self.video_cache[key]["container"].close()
                        del self.video_cache[key]

    def _freeze_uniforms(self, display: str):
        """Give the shader(s) currently drawn on a display their own copy of the uniforms (resolving any
        uniform fade in progress), so new animation defaults only reach the incoming shader."""
        state = self.shaders[display]
        snapshot = None
        for key in ("current", "target"):
            obj = state.get(key)
            if obj is None or obj.get("frozen_uniforms") is not None:
                continue
            if snapshot is None:
                snapshot = (
                    dict(self._resolve_uniform_transition(state)) if state["uniform_transition_start"] is not None
                    else dict(state["uniforms"]),
                    {k: dict(v) for k, v in state["rainbow_uniforms"].items()},
                    dict(state["external_color_uniforms"]),
                )
            obj["frozen_uniforms"] = snapshot
        # the incoming shader starts from its own defaults, not from a fade of the previous animation's values
        state["uniform_transition_start"] = None
        state["uniforms_from"] = {}

    def _apply_uniform(self, display: str, uniform_name: str, uniform_config: dict, phase: float = 0.0):
        """Apply a uniform value to a display"""
        try:
            uniform_type = uniform_config.get("type")
            value = uniform_config.get("value")

            if value is None:
                return

            # Convert list to tuple for OpenGL
            if isinstance(value, list):
                value = tuple(value)

            self.shaders[display]["uniforms"][uniform_name] = value

            rainbow_uniforms = self.shaders[display]["rainbow_uniforms"]
            if uniform_config.get("rainbow"):
                rainbow_uniforms[uniform_name] = {
                    "type": uniform_type,
                    "max": uniform_config.get("max"),
                    "phase": phase,
                }
            else:
                rainbow_uniforms.pop(uniform_name, None)

            # externalColor/externalColorAnalogous only apply to vec3 - any
            # other type is silently ignored (flag has no effect).
            external_color_uniforms = self.shaders[display]["external_color_uniforms"]
            if uniform_type == "vec3" and uniform_config.get("externalColorAnalogous"):
                external_color_uniforms[uniform_name] = "analogous"
            elif uniform_type == "vec3" and uniform_config.get("externalColor"):
                external_color_uniforms[uniform_name] = "primary"
            else:
                external_color_uniforms.pop(uniform_name, None)

            print(
                f"[Renderer] Set default uniform '{uniform_name}' = {value} on {display}"
            )

        except Exception as e:
            print(f"[Renderer] Error applying uniform '{uniform_name}': {e}")

    def _current_boop_blend(self) -> float:
        """0..1 blend factor between normal and rainbow-override uniform
        values, smoothly ramping on each boop start/end edge."""
        target = 1.0 if self.boop_active else 0.0
        if self.boop_transition_start is None:
            return target

        elapsed = time.time() - self.boop_transition_start
        alpha = min(1.0, elapsed / self.rainbow_fade_duration)
        alpha = alpha * alpha * (3.0 - 2.0 * alpha)  # smoothstep
        return self.boop_blend_from + (target - self.boop_blend_from) * alpha

    def _rainbow_uniform_value(self, rainbow_info: dict):
        """Compute the boop-triggered override value for a uniform flagged
        rainbow: true, or None if this uniform type doesn't support it."""
        uniform_type = rainbow_info.get("type")

        if uniform_type == "vec3":
            hue = (time.time() * self.rainbow_cycle_speed + rainbow_info.get("phase", 0.0)) % 1.0
            return colorsys.hsv_to_rgb(hue, 1.0, 1.0)
        elif uniform_type == "float":
            max_val = rainbow_info.get("max")
            if max_val is not None:
                return float(max_val)

        return None

    def _current_external_color_blend(self) -> float:
        """0..1 blend factor between normal and external-color-override
        uniform values, smoothly ramping on each mode toggle edge."""
        target = 1.0 if self.external_color_mode else 0.0
        if self.external_color_transition_start is None:
            return target

        elapsed = time.time() - self.external_color_transition_start
        alpha = min(1.0, elapsed / self.external_color_fade_duration)
        alpha = alpha * alpha * (3.0 - 2.0 * alpha)  # smoothstep
        return self.external_color_blend_from + (target - self.external_color_blend_from) * alpha

    def _external_color_blend_for_uniform(self, state: dict, uniform_name: str, boop_blend: float, external_color_blend: float) -> float:
        """External-color blend for one uniform, with boop/rainbow given
        priority: if this uniform is also flagged rainbow, its external-color
        contribution is suppressed proportionally to boop_blend (matches the
        ESP32/Teensy priority, where boop always wins over Follow External
        Color), rather than the two overrides just stomping on each other."""
        if uniform_name in state["rainbow_uniforms"]:
            return external_color_blend * (1.0 - boop_blend)
        return external_color_blend

    def _update_external_color_smoothing(self):
        """Ease external_color_smooth_hue toward the latest sensor reading's
        hue, taking the shortest way around the color wheel. Time-based (not
        per-call), so being invoked more than once at the same instant
        (once per display per frame) doesn't over-step."""
        if self.external_color is None:
            return

        target_hue, _, _ = colorsys.rgb_to_hsv(*self.external_color)
        now = time.time()
        if self.external_color_smooth_hue is None:
            self.external_color_smooth_hue = target_hue
            self.external_color_smooth_last_update = now
            return

        dt = now - self.external_color_smooth_last_update
        self.external_color_smooth_last_update = now
        if dt <= 0:
            return

        t = 1.0 - math.exp(-dt / self.EXTERNAL_COLOR_SMOOTH_TIME_CONSTANT)
        delta = (target_hue - self.external_color_smooth_hue + 0.5) % 1.0 - 0.5
        self.external_color_smooth_hue = (self.external_color_smooth_hue + delta * t) % 1.0

    def _external_color_uniform_value(self, variant: str):
        """Compute the Follow External Color override value for a uniform
        flagged externalColor: true / externalColorAnalogous: true, or None
        if no color reading has arrived yet."""
        if self.external_color is None:
            return None

        self._update_external_color_smoothing()
        hue = self.external_color_smooth_hue
        if variant == "analogous":
            hue = (hue + self.EXTERNAL_COLOR_ANALOGOUS_OFFSET) % 1.0
        return colorsys.hsv_to_rgb(hue, 1.0, 1.0)

    def _lerp_uniform(self, a, b, t):
        """Linearly interpolate between two uniform values"""
        if isinstance(a, (int, float)) and isinstance(b, (int, float)):
            result = a + (b - a) * t
            return int(round(result)) if isinstance(a, int) and isinstance(b, int) else result
        elif isinstance(a, tuple) and isinstance(b, tuple):
            return tuple(a[i] + (b[i] - a[i]) * t for i in range(min(len(a), len(b))))
        return b  # Can't interpolate, snap to target

    def _resolve_uniform_transition(self, state):
        """Compute current interpolated uniform values mid-transition, return as dict"""
        if state["uniform_transition_start"] is None:
            return dict(state["uniforms"])
        elapsed = time.time() - state["uniform_transition_start"]
        alpha = min(1.0, elapsed / state["uniform_transition_duration"])
        # Smoothstep easing
        alpha = alpha * alpha * (3.0 - 2.0 * alpha)
        resolved = {}
        for name, target_val in state["uniforms"].items():
            if name in state["uniforms_from"]:
                resolved[name] = self._lerp_uniform(state["uniforms_from"][name], target_val, alpha)
            else:
                resolved[name] = target_val
        return resolved

    def handle_uniform_command(self, payload: str):
        """Handle uniform update command

        Format: JSON {"display": "left"|"right"|"both", "name": "speed", "type": "float", "value": 2.5}
        """
        try:
            data = json.loads(payload)
            display = data["display"]
            uniform_name = data["name"]
            uniform_type = data["type"]
            value = data["value"]

            # Parse value based on type
            if uniform_type == "float":
                value = float(value)
            elif uniform_type == "int":
                value = int(value)
            elif uniform_type in ["vec2", "vec3", "vec4"]:
                # Ensure it's a tuple for OpenGL
                if isinstance(value, list):
                    value = tuple(value)
                elif isinstance(value, str):
                    # Handle space or comma-separated strings
                    value = tuple(
                        float(x.strip()) for x in value.replace(",", " ").split()
                    )
            else:
                print(f"[Renderer] Unknown uniform type: {uniform_type}")
                return

            if display in ["left", "right"]:
                self.shaders[display]["uniforms"][uniform_name] = value
            elif display == "both":
                self.shaders["left"]["uniforms"][uniform_name] = value
                self.shaders["right"]["uniforms"][uniform_name] = value

            print(f"[Renderer] Set uniform '{uniform_name}' = {value} on {display}")

            # Publish updated uniform status
            self.publish_uniform_status()

        except Exception as e:
            print(f"[Renderer] Error handling uniform command: {e}")
            import traceback

            traceback.print_exc()

    def handle_resource_command(self, payload: str):
        """Handle a request to swap the image bound to a resource uniform on the live shader.

        Format: JSON {"display": "left"|"right"|"both", "name": "uCenterImage", "file": "Boxplot.png"}

        Texture creation touches the GL context, which only the main render thread owns,
        so this just queues the swap (same pattern as shader loads) instead of doing it here.
        """
        try:
            data = json.loads(payload)
            display = data["display"]
            resource_name = data["name"]
            file = data["file"]
            self.command_queue.put(("resource", display, resource_name, file))
        except Exception as e:
            print(f"[Renderer] Error handling resource command: {e}")
            import traceback

            traceback.print_exc()

    def _apply_resource_command(self, display: str, resource_name: str, file: str):
        """Swap the texture bound to an image resource. Must run on the main (GL) thread."""
        tex = self._load_image_texture(file)
        if tex is None:
            print(f"[Renderer] Cannot switch '{resource_name}' to '{file}': image not found")
            return

        displays = ["left", "right"] if display == "both" else [display]
        for disp in displays:
            state = self.shaders[disp]
            for shader_obj in (state["current"], state["target"]):
                if shader_obj is None:
                    continue
                res = shader_obj["resources"].get(resource_name)
                if res is None or res.get("type") != "image":
                    continue
                res["texture"] = tex
                res["file"] = file

        print(f"[Renderer] Set resource '{resource_name}' = '{file}' on {display}")
        self.publish_resource_status()

    def handle_control_command(self, payload: str):
        """Handle control commands (quit, reload, etc.)"""
        if payload == "quit":
            print("[Renderer] Received quit command")
            self.running = False
        elif payload == "reload_config":
            print("[Renderer] Reloading configuration...")
            self.reload_config()
        else:
            print(f"[Renderer] Unknown command: {payload}")

    def reload_config(self):
        """Reload configuration from file"""
        try:
            from config.loader import ConfigLoader
            self.config_loader = ConfigLoader()
            transition_config = self.config_loader.get_transition_config()
            self.blur_enabled = transition_config.blur.enabled
            self.blur_strength = transition_config.blur.strength
            self.default_transition_shader = transition_config.shader
            self.scan_shaders()
            self.publish_shader_status()
            self.publish_uniform_status()
            self.publish_resource_status()
            print("[Renderer] Configuration reloaded")
        except Exception as e:
            print(f"[Renderer] Error reloading config: {e}")

    def publish_fps_data(self):
        """Publish FPS data to MQTT"""
        if not self.monitoring_enabled or not self.mqtt_client:
            return

        try:
            current_time = time.time()
            elapsed = current_time - self.fps_start_time
            if elapsed > 0:
                instant_fps = self.fps_counter / elapsed
                self.fps_history.append(instant_fps)

                if len(self.fps_history) > self.fps_smoothing_frames:
                    self.fps_history.pop(0)

                self.current_fps = sum(self.fps_history) / len(self.fps_history)

            fps_data = {
                "fps": round(self.current_fps, 1),
                "timestamp": current_time,
                "displays": {
                    "left": {
                        "resolution": {
                            "width": int(
                                self.display_width
                                * self.shaders["left"]["render_scale"]
                            ),
                            "height": int(
                                self.display_height
                                * self.shaders["left"]["render_scale"]
                            ),
                        },
                        "scale": self.shaders["left"]["render_scale"],
                    },
                    "right": {
                        "resolution": {
                            "width": int(
                                self.display_width
                                * self.shaders["right"]["render_scale"]
                            ),
                            "height": int(
                                self.display_height
                                * self.shaders["right"]["render_scale"]
                            ),
                        },
                        "scale": self.shaders["right"]["render_scale"],
                    },
                },
            }

            self.mqtt_client.publish(
                "protogen/fins/renderer/status/performance",
                json.dumps(fps_data),
                retain=True,
            )

            # Reset counters
            self.fps_counter = 0
            self.fps_start_time = current_time
            self.last_fps_publish = current_time

        except Exception as e:
            print(f"[Renderer] Error publishing FPS data: {e}")

    def _compute_rainbow_phases(self, uniforms_config: dict) -> dict:
        """Assign each vec3 uniform flagged rainbow: true a hue phase offset,
        in config declaration order, spaced 1/3 of a period apart (wraps
        after 3) so up to 3 simultaneous rainbow uniforms cycle dephased
        instead of all showing the same color at once."""
        phases = {}
        vec3_count = 0
        for name, cfg in uniforms_config.items():
            variants = [cfg]
            if isinstance(cfg, dict) and ("left" in cfg or "right" in cfg):
                variants = [v for k, v in cfg.items() if k in ("left", "right")]

            is_vec3_rainbow = any(
                isinstance(v, dict) and v.get("rainbow") and v.get("type") == "vec3"
                for v in variants
            )
            if is_vec3_rainbow:
                phases[name] = (vec3_count % 3) / 3.0
                vec3_count += 1
        return phases

    def scan_shaders(self):
        """Load shaders from config with their metadata"""
        try:
            # Get animations from config
            animations = self.config_loader.config.get("animations", {})

            self.available_shaders = []
            self.shader_metadata = {}

            for anim_name, anim_config in animations.items():
                uniforms_config = anim_config.get("uniforms", {})
                # Store metadata for this animation
                self.shader_metadata[anim_name] = {
                    "name": anim_config.get("name", anim_name),
                    "emoji": anim_config.get("emoji", ""),
                    "type": anim_config.get("type", "base"),
                    "left_shader": anim_config.get("left_shader"),
                    "right_shader": anim_config.get("right_shader"),
                    "uniforms": uniforms_config,
                    "rainbow_phases": self._compute_rainbow_phases(uniforms_config),
                    "resources": anim_config.get("resources", {}),
                    "render_scale": anim_config.get("render_scale", 1.0),
                    "transition_shader": anim_config.get("transition_shader", None),
                }
                self.available_shaders.append(anim_name)

            self.available_shaders.sort()
            print(
                f"[Renderer] Loaded {len(self.available_shaders)} animations from config: {', '.join(self.available_shaders)}"
            )

            # Scan available transition shaders from disk
            self.available_transition_shaders = sorted([
                f[:-5] for f in os.listdir(self.transition_dir) if f.endswith(".glsl")
            ])
            print(f"[Renderer] Found {len(self.available_transition_shaders)} transition shaders: {', '.join(self.available_transition_shaders)}")

            # Scan available images (for the web UI's image-resource picker)
            image_exts = (".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp")
            self.available_images = sorted([
                f for f in os.listdir(self.image_dir) if f.lower().endswith(image_exts)
            ])

        except Exception as e:
            print(f"[Renderer] Error loading animations: {e}")
            import traceback

            traceback.print_exc()

    def publish_shader_status(self):
        """Publish current shader status to MQTT"""
        if not self.mqtt_client:
            return

        try:
            # Build animations list with metadata
            animations_list = []
            for shader_name in self.available_shaders:
                metadata = self.shader_metadata.get(shader_name, {})
                animation_info = {
                    "id": shader_name,
                    "name": metadata.get("name", shader_name.replace("_", " ").title()),
                    "emoji": metadata.get("emoji", ""),
                    "type": metadata.get("type", "base"),
                    "uniforms": [],
                    "resources": [
                        {"name": res_name, "type": "image", "file": res_config.get("file")}
                        for res_name, res_config in metadata.get("resources", {}).items()
                        if res_config.get("type") == "image"
                    ],
                }

                # Add uniform metadata if available
                if "uniforms" in metadata:
                    for uniform_name, uniform_config in metadata["uniforms"].items():
                        # Check if this is a per-display uniform (has left/right keys)
                        if "left" in uniform_config and "right" in uniform_config:
                            # Use left side config as the template (web UI will apply to both)
                            config = uniform_config["left"]
                            uniform_info = {
                                "name": uniform_name,
                                "type": config.get("type", "float"),
                                "target": "per-display",  # Mark as per-display
                                "value": {
                                    "left": config.get("value"),
                                    "right": uniform_config["right"].get("value"),
                                },
                            }
                        else:
                            # Simple uniform (applies to both displays)
                            uniform_info = {
                                "name": uniform_name,
                                "type": uniform_config.get("type", "float"),
                                "target": "both",
                                "value": uniform_config.get("value"),
                            }
                            config = uniform_config

                        # Add range info if available
                        if "min" in config:
                            uniform_info["min"] = config["min"]
                        if "max" in config:
                            uniform_info["max"] = config["max"]
                        if "step" in config:
                            uniform_info["step"] = config["step"]

                        animation_info["uniforms"].append(uniform_info)

                animations_list.append(animation_info)

            status = {
                "available": self.available_shaders,
                "transition_shaders": self.available_transition_shaders,
                "available_images": self.available_images,
                "animations": animations_list,  # Include full metadata
                "current": {
                    "left": self.shaders["left"]["current_name"],
                    "right": self.shaders["right"]["current_name"],
                },
                "transition": {
                    "left": {
                        "active": self.shaders["left"]["transition_start"] is not None,
                        "target": self.shaders["left"]["target_name"],
                        "queued": self.shaders["left"]["queued"] is not None,
                    },
                    "right": {
                        "active": self.shaders["right"]["transition_start"] is not None,
                        "target": self.shaders["right"]["target_name"],
                        "queued": self.shaders["right"]["queued"] is not None,
                    },
                },
            }

            self.mqtt_client.publish(
                "protogen/fins/renderer/status/shader", json.dumps(status), retain=True
            )

        except Exception as e:
            print(f"[Renderer] Error publishing shader status: {e}")

    def publish_uniform_status(self):
        """Publish current uniform status to MQTT"""
        if not self.mqtt_client:
            return

        try:
            # Only publish uniforms that belong to the current (or transitioning target) shader
            all_uniforms = {}

            # Get shader names - prefer target if transitioning, otherwise current
            left_shader_name = self.shaders["left"].get("target_name") or self.shaders[
                "left"
            ].get("current_name")
            right_shader_name = self.shaders["right"].get(
                "target_name"
            ) or self.shaders["right"].get("current_name")

            # If no shader is loaded yet, publish empty uniforms
            if not left_shader_name:
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/uniform", json.dumps({}), retain=True
                )
                return

            # Use the left shader's metadata (or right if left doesn't exist)
            shader_name = left_shader_name or right_shader_name
            if shader_name not in self.shader_metadata:
                # No metadata, publish empty
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/uniform", json.dumps({}), retain=True
                )
                return

            shader_config = self.shader_metadata[shader_name]
            uniforms_config = shader_config.get("uniforms", {})

            # Only include uniforms that are defined in the current shader's config
            for uniform_name, uniform_config in uniforms_config.items():
                # Check if this is per-display or global
                if "left" in uniform_config or "right" in uniform_config:
                    # Per-display uniform
                    left_config = uniform_config.get("left", {})
                    right_config = uniform_config.get("right", {})

                    all_uniforms[uniform_name] = {
                        "type": left_config.get("type", "float"),
                        "per_display": True,
                        "left": self.shaders["left"]["uniforms"].get(
                            uniform_name, left_config.get("value", 0.0)
                        ),
                        "right": self.shaders["right"]["uniforms"].get(
                            uniform_name, right_config.get("value", 0.0)
                        ),
                    }

                    # Add metadata if available
                    if "min" in left_config:
                        all_uniforms[uniform_name]["min"] = left_config["min"]
                    if "max" in left_config:
                        all_uniforms[uniform_name]["max"] = left_config["max"]
                    if "step" in left_config:
                        all_uniforms[uniform_name]["step"] = left_config["step"]
                else:
                    # Global uniform (both displays)
                    value = self.shaders["left"]["uniforms"].get(
                        uniform_name, uniform_config.get("value")
                    )
                    if isinstance(value, tuple):
                        value = list(value)

                    all_uniforms[uniform_name] = {
                        "value": value,
                        "type": uniform_config.get(
                            "type", self._infer_uniform_type(value)
                        ),
                    }

                    # Add metadata if available
                    if "min" in uniform_config:
                        all_uniforms[uniform_name]["min"] = uniform_config["min"]
                    if "max" in uniform_config:
                        all_uniforms[uniform_name]["max"] = uniform_config["max"]
                    if "step" in uniform_config:
                        all_uniforms[uniform_name]["step"] = uniform_config["step"]

            self.mqtt_client.publish(
                "protogen/fins/renderer/status/uniform",
                json.dumps(all_uniforms),
                retain=True,
            )

        except Exception as e:
            print(f"[Renderer] Error publishing uniform status: {e}")
            import traceback

            traceback.print_exc()

    def publish_resource_status(self):
        """Publish the currently-bound image file for each image resource, per display."""
        if not self.mqtt_client:
            return

        try:
            all_resources = {}

            left_shader_name = self.shaders["left"].get("target_name") or self.shaders[
                "left"
            ].get("current_name")
            right_shader_name = self.shaders["right"].get(
                "target_name"
            ) or self.shaders["right"].get("current_name")
            shader_name = left_shader_name or right_shader_name

            if not shader_name or shader_name not in self.shader_metadata:
                self.mqtt_client.publish(
                    "protogen/fins/renderer/status/resource", json.dumps({}), retain=True
                )
                return

            resources_config = self.shader_metadata[shader_name].get("resources", {})

            def bound_file(display, res_name, default_file):
                state = self.shaders[display]
                shader_obj = state["target"] or state["current"]
                if shader_obj:
                    res = shader_obj["resources"].get(res_name)
                    if res:
                        return res.get("file", default_file)
                return default_file

            for res_name, res_config in resources_config.items():
                if res_config.get("type") != "image":
                    continue
                default_file = res_config.get("file")
                all_resources[res_name] = {
                    "type": "image",
                    "left": bound_file("left", res_name, default_file),
                    "right": bound_file("right", res_name, default_file),
                }

            self.mqtt_client.publish(
                "protogen/fins/renderer/status/resource",
                json.dumps(all_resources),
                retain=True,
            )

        except Exception as e:
            print(f"[Renderer] Error publishing resource status: {e}")
            import traceback

            traceback.print_exc()

    def _infer_uniform_type(self, value):
        """Infer uniform type from value"""
        if isinstance(value, (int, np.integer)):
            return "int"
        elif isinstance(value, (float, np.floating)):
            return "float"
        elif isinstance(value, (tuple, list)):
            length = len(value)
            if length == 2:
                return "vec2"
            elif length == 3:
                return "vec3"
            elif length == 4:
                return "vec4"
        return "unknown"

    def init_gl(self):
        """Initialize OpenGL context and resources"""
        os.environ["DISPLAY"] = ":0"
        os.environ["SDL_VIDEO_WINDOW_POS"] = f"{self.left_x},{self.display_y}"
        pygame.init()

        # Create single wide window for both displays
        self.screen = pygame.display.set_mode(
            (self.total_width, self.total_height),
            pygame.OPENGL | pygame.DOUBLEBUF | pygame.NOFRAME,
            vsync=1 if self.vsync else 0,
        )
        pygame.display.set_caption("Protosuit Renderer")

        # Create OpenGL context
        self.ctx = moderngl.create_context(require=310)
        self.ctx.viewport = (0, 0, self.total_width, self.total_height)

        # Create framebuffers for each display
        for display in ["left", "right"]:
            render_width = int(
                self.display_width * self.shaders[display]["render_scale"]
            )
            render_height = int(
                self.display_height * self.shaders[display]["render_scale"]
            )
            self.fbos[display] = create_framebuffers(
                self.ctx, render_width, render_height
            )
            self.feedback_fbos[display] = create_framebuffers(
                self.ctx, render_width, render_height
            )
            for fbo in self.feedback_fbos[display]:
                fbo.use()
                self.ctx.clear(0.0, 0.0, 0.0, 0.0)

        self.feedback_fallback_texture = self.ctx.texture((1, 1), 4, dtype="f1")
        self.feedback_fallback_texture.write(bytes(4))

        # Minimal copy shader for upscaling / mirroring offscreen images onto the screen
        self.blit_program, self.blit_vao, self.blit_vbo = create_blit_shader(self.ctx)

        # Create blend shader from transition shader file
        self._load_transition_shader(self.default_transition_shader)

        # Create audio FFT texture (512x2, single-channel float32)
        # Row 0 = FFT magnitudes, Row 1 = waveform data
        self.audio_texture = self.ctx.texture((512, 2), 1, dtype="f4")
        self.audio_texture.filter = (moderngl.LINEAR, moderngl.LINEAR)

        print("[Renderer] OpenGL initialized")
        print(f"[Renderer] Window size: {self.total_width}x{self.total_height}")
        print(f"[Renderer] VSync: {'enabled' if self.vsync else 'disabled'}")

    def _recreate_fbos(self, display: str):
        """Recreate framebuffers for a display at current render scale"""
        try:
            # Release old framebuffers
            for fbo in self.fbos[display]:
                if fbo:
                    fbo.release()
            for fbo in self.feedback_fbos[display]:
                if fbo:
                    fbo.release()

            render_width = int(
                self.display_width * self.shaders[display]["render_scale"]
            )
            render_height = int(
                self.display_height * self.shaders[display]["render_scale"]
            )

            print(
                f"[Renderer] Recreating FBOs for {display} at {render_width}x{render_height} (scale: {self.shaders[display]['render_scale']})"
            )

            # Create new framebuffers
            self.fbos[display] = create_framebuffers(
                self.ctx, render_width, render_height
            )
            self.feedback_fbos[display] = create_framebuffers(
                self.ctx, render_width, render_height
            )
            for fbo in self.feedback_fbos[display]:
                fbo.use()
                self.ctx.clear(0.0, 0.0, 0.0, 0.0)
            self.feedback_write_idx[display] = 0

            print(f"[Renderer] FBOs created successfully for {display}")
        except Exception as e:
            print(f"[Renderer] ERROR creating FBOs for {display}: {e}")
            print(
                f"[Renderer] Context info: valid={self.ctx is not None}, dimensions={render_width}x{render_height}"
            )
            import traceback

            traceback.print_exc()
            # Keep old FBOs if recreation fails
            raise

        # Recompile current shader at new resolution
        if self.shaders[display]["current"]:
            shader_src = self.shaders[display]["current"].get("source")
            if shader_src:
                old_shader = self.shaders[display]["current"]
                self.shaders[display]["current"] = compile_shader(
                    self.ctx, shader_src, render_width, render_height
                )
                if old_shader and self.shaders[display]["current"]:
                    self.shaders[display]["current"]["start_time"] = old_shader[
                        "start_time"
                    ]
                    self.shaders[display]["current"]["frame"] = old_shader["frame"]
                    for k in ("phases", "phase_t"):              # the time-integrated settings carry on too
                        if k in old_shader:
                            self.shaders[display]["current"][k] = old_shader[k]
                    self.shaders[display]["current"]["resources"] = old_shader.get(
                        "resources", {}
                    )
                    self.shaders[display]["current"]["uses_feedback"] = (
                        "prevFrame" in self.shaders[display]["current"]["program"]
                    )
                if old_shader:
                    try:
                        old_shader["vao"].release()
                        old_shader["program"].release()
                        old_shader["vbo"].release()
                    except:
                        pass

        if self.shaders[display]["target"]:
            shader_src = self.shaders[display]["target"].get("source")
            if shader_src:
                old_shader = self.shaders[display]["target"]
                self.shaders[display]["target"] = compile_shader(
                    self.ctx, shader_src, render_width, render_height
                )
                if old_shader and self.shaders[display]["target"]:
                    self.shaders[display]["target"]["resources"] = old_shader.get(
                        "resources", {}
                    )
                    self.shaders[display]["target"]["uses_feedback"] = (
                        "prevFrame" in self.shaders[display]["target"]["program"]
                    )
                if old_shader:
                    try:
                        old_shader["vao"].release()
                        old_shader["program"].release()
                        old_shader["vbo"].release()
                    except:
                        pass

    def _load_transition_shader(self, name: str):
        """Load a transition shader from assets/shaders/transition/<name>.glsl"""
        path = os.path.join(self.transition_dir, f"{name}.glsl")
        if not os.path.exists(path):
            print(f"[Renderer] Transition shader not found: {path}")
            return

        try:
            with open(path, "r") as f:
                fragment_source = f.read()

            new_program, new_vao, new_vbo = create_blend_shader(self.ctx, fragment_source)

            # Release previous blend shader resources
            if self.blend_vao is not None:
                self.blend_vao.release()
            if self.blend_program is not None:
                self.blend_program.release()
            if self.blend_vbo is not None:
                self.blend_vbo.release()

            self.blend_program = new_program
            self.blend_vao = new_vao
            self.blend_vbo = new_vbo
            self.current_transition_shader = name
            print(f"[Renderer] Transition shader loaded: {name}")

        except Exception as e:
            print(f"[Renderer] Error loading transition shader '{name}': {e}")
            import traceback
            traceback.print_exc()

    def _apply_scale_change(self, display: str, new_scale: float):
        """Apply a resolution scale change"""
        if new_scale == self.shaders[display]["render_scale"]:
            return

        self.shaders[display]["scale_changing"] = True

        # Cancel any ongoing transition
        if self.shaders[display]["target"]:
            if self.shaders[display]["current"]:
                self._release_shader_resources(self.shaders[display]["current"])
                try:
                    self.shaders[display]["current"]["vao"].release()
                    self.shaders[display]["current"]["program"].release()
                    self.shaders[display]["current"]["vbo"].release()
                except:
                    pass
            self.shaders[display]["current"] = self.shaders[display]["target"]
            self.shaders[display]["target"] = None
            self.shaders[display]["transition_start"] = None

        self.shaders[display]["render_scale"] = new_scale
        self._recreate_fbos(display)
        self.shaders[display]["scale_change_frame_count"] = 0

        print(f"[Renderer] Scale changed for {display}: {new_scale}")

    def set_shader(
        self,
        display: str,
        shader_source: str,
        transition_duration: float,
        target_scale: float = None,
        shader_name: str = None,
        resources: dict = None,
    ):
        """Set a new shader for a display with transition"""
        state = self.shaders[display]
        resources = resources or {}

        # If already transitioning, queue this shader
        if state["transition_start"] is not None and state["target"] is not None:
            print(
                f"[Renderer] Transition in progress for {display}, queueing shader change"
            )
            state["queued"] = (
                shader_source,
                transition_duration,
                target_scale,
                shader_name,
                resources,
            )
            return

        # If scale is changing, defer this shader load
        if state["scale_changing"]:
            print(
                f"[Renderer] Deferring shader load for {display} until scale change completes"
            )
            state["pending"] = (
                shader_source,
                transition_duration,
                target_scale,
                shader_name,
                resources,
            )
            return

        # Handle scale change logic
        if target_scale is not None and target_scale != state["render_scale"]:
            if target_scale > state["render_scale"]:
                # Upscaling: defer until after transition
                print(
                    f"[Renderer] {display} upscaling {state['render_scale']} -> {target_scale}: will apply AFTER transition"
                )
                state["pending_scale"] = target_scale
            else:
                # Downscaling: apply immediately
                print(
                    f"[Renderer] {display} downscaling {state['render_scale']} -> {target_scale}: applying BEFORE transition"
                )
                self._apply_scale_change(display, target_scale)

        render_width = int(self.display_width * state["render_scale"])
        render_height = int(self.display_height * state["render_scale"])

        new_shader = compile_shader(
            self.ctx, shader_source, render_width, render_height
        )

        if new_shader is None:
            print(f"[Renderer] Failed to compile shader for {display}")
            return

        new_shader["uses_feedback"] = "prevFrame" in new_shader["program"]
        new_shader["events"] = "@events" in shader_source      # reports its state in the corner pixel

        # Load declared resources (images, audio bindings, etc.)
        new_shader["resources"] = self._load_resources(resources)

        # If this shader uses audio and mic isn't available, trigger a retry
        uses_audio = any(r["type"] == "audio" for r in new_shader["resources"].values())
        if uses_audio and not self.audio_capture.available:
            print("[Renderer] Audio shader loaded but no mic - requesting audio retry")
            self.audio_capture.request_retry()

        if state["current"] is None:
            # First shader, no transition
            state["current"] = new_shader
            state["current_name"] = shader_name
            # If there's a pending scale, apply it now
            if state["pending_scale"] is not None:
                self._apply_scale_change(display, state["pending_scale"])
                state["pending_scale"] = None

            # Publish status for first shader load (check if both displays are set)
            if display == "both" or (
                self.shaders["left"]["current"] and self.shaders["right"]["current"]
            ):
                self.publish_shader_status()
                self.publish_uniform_status()
                self.publish_resource_status()
        else:
            # Start transition
            state["target"] = new_shader
            state["target_name"] = shader_name
            state["transition_start"] = time.time()
            state["transition_duration"] = transition_duration

            print(
                f"[Renderer] Shader set for {display} (transition: {transition_duration}s)"
            )

            # Publish updated shader and uniform status immediately
            # This allows adjusting uniforms for the incoming shader while it transitions
            self.publish_shader_status()
            self.publish_uniform_status()
            self.publish_resource_status()

    # ------------------------------------------------------------------ settings that move with time (2026-12-05)
    # A shader that computes "iTime * speed" jumps when speed changes (the whole elapsed time is re-scaled: a big
    # rollback or fast-forward). Instead it declares what it needs and the renderer sums it frame by frame, on the
    # values actually shown (glides and overrides included), so a speed change only makes it slow down or speed up
    # from where it is:
    #   uniform float speedPhase;          integral of speed dt (seconds x speed), replaces iTime * speed
    #   uniform float periodCycles;        integral of dt / period (cycles), replaces iTime / period
    #   uniform float bpm_speedPhase;      integral of bpm * speed dt, replaces iTime * bpm * speed
    # Starts at 0 with the shader (like iTime), so a constant setting gives exactly the old picture.
    @staticmethod
    def _phase_requests(program):
        outputs = []
        try:
            members = list(program)
        except TypeError:
            members = []
        for name in members:
            if name.endswith("Phase") and len(name) > 5:
                parts = name[:-5].split("_")
                if 1 <= len(parts) <= 2 and all(parts):
                    outputs.append((name, "phase", parts))
            elif name.endswith("Cycles") and len(name) > 6:
                outputs.append((name, "cycles", [name[:-6]]))
        inputs = {p for _, _, parts in outputs for p in parts}
        return {"outputs": outputs, "inputs": inputs}

    # Music clock (2026-12-06): during a show the choreo player sends where the song is,
    # {"beat": beats at wall time "at", "bpm", "meter"} (downbeats on multiples of meter), at the start,
    # on a seek, on a tempo change and every 2 s, then {"off": true}. While it is fresh, an animation with a
    # "bpm" setting runs at the song's tempo and its bpmPhase is the song's position (beats x 60), so its
    # beats and bars land on the music's. Each resync glides over 0.5 s (no visible jump for small drifts);
    # without news for 6 s, the animation runs free again from where it is.
    MUSIC_CLOCK_STALE_S = 6.0
    MUSIC_CLOCK_GLIDE_S = 0.5

    def handle_music_clock(self, payload):
        try:
            d = json.loads(payload)
        except (TypeError, ValueError):
            return
        if not isinstance(d, dict) or d.get("off"):
            if getattr(self, "music_clock", None) is not None:
                print("[Renderer] Music clock off", flush=True)
            self.music_clock = None
            return
        try:
            clock = {"beat": float(d["beat"]), "bpm": float(d["bpm"]), "at": float(d.get("at", time.time())),
                     "recv": time.time(), "glide": 0.0}
        except (KeyError, TypeError, ValueError):
            return
        if clock["bpm"] <= 0:
            return
        old = self._live_music_clock()
        if old is None:
            print(f"[Renderer] Music clock on: beat {clock['beat']:.2f}, {clock['bpm']:.2f} bpm", flush=True)
        else:
            drift = self._music_beats(old, clock["recv"]) - self._music_beats(clock, clock["recv"])
            if abs(drift) < 0.25:                                # a small drift glides; a seek jumps
                clock["glide"] = drift
            if abs(drift) * 60000.0 / clock["bpm"] > 10.0:       # worth knowing: more than 10 ms
                print(f"[Renderer] Music clock resync: {drift * 60000.0 / clock['bpm']:+.0f} ms"
                      f" ({clock['bpm']:.2f} bpm)", flush=True)
        self.music_clock = clock

    def _music_beats(self, clock, now):
        beats = clock["beat"] + (now - clock["at"]) * clock["bpm"] / 60.0
        g = max(0.0, 1.0 - (now - clock["recv"]) / self.MUSIC_CLOCK_GLIDE_S)
        return beats + clock["glide"] * g

    def _live_music_clock(self):
        clock = getattr(self, "music_clock", None)
        if clock is not None and time.time() - clock["recv"] > self.MUSIC_CLOCK_STALE_S:
            clock = None
        return clock

    @staticmethod
    def _integrate_phases(shader_obj, program, outputs, values):
        now = time.time()
        dt = now - shader_obj.get("phase_t", shader_obj["start_time"])
        shader_obj["phase_t"] = now
        phases = shader_obj.setdefault("phases", {})
        for name, kind, parts in outputs:
            if not all(p in values for p in parts):
                continue                                        # not (or not yet) a setting of this animation
            try:
                if kind == "cycles":
                    v = float(values[parts[0]])
                    rate = 1.0 / v if abs(v) > 1e-3 else 0.0
                else:
                    rate = 1.0
                    for p in parts:
                        rate *= float(values[p])
            except (TypeError, ValueError):
                continue                                        # not a float setting
            phases[name] = phases.get(name, 0.0) + rate * max(0.0, dt)
            program[name].value = phases[name]

    def render_shader(self, display: str, shader_obj, target_fbo=None, feedback_texture=None):
        """Render a shader to a framebuffer"""
        if shader_obj is None:
            return

        state = self.shaders[display]
        render_width = int(self.display_width * state["render_scale"])
        render_height = int(self.display_height * state["render_scale"])

        if target_fbo:
            target_fbo.use()
            self.ctx.viewport = (0, 0, render_width, render_height)
            self.ctx.clear(0.0, 0.0, 0.0)

        # Update uniforms
        program = shader_obj["program"]
        if "iTime" in program:
            program["iTime"].value = time.time() - shader_obj["start_time"]
        if "frame" in program:
            program["frame"].value = shader_obj["frame"]
        if "iResolution" in program:
            program["iResolution"].value = (float(render_width), float(render_height))
        if "iBoop" in program:
            # 0..1, ramps in/out over 0.5 s on each boop (same blend as the rainbow override)
            program["iBoop"].value = float(self._current_boop_blend())
        if "iFace" in program:
            program["iFace"].value = self.face
        if "iFacePrev" in program:
            program["iFacePrev"].value = self.face_prev
        if "iFaceTime" in program:
            program["iFaceTime"].value = float(time.time() - self.face_change_time)
        if "iSensors" in program:
            program["iSensors"].value = self.sensors
        if "iSystem" in program:
            program["iSystem"].value = self.system
        if "iDate" in program:
            lt = time.localtime()
            program["iDate"].value = (float(lt.tm_year), float(lt.tm_mon), float(lt.tm_mday),
                                      float(lt.tm_hour * 3600 + lt.tm_min * 60) + (time.time() % 60.0))
        if "iBoopTime" in program:
            # seconds since the last boop STARTED (keeps counting after the boop ends, so a shader can play
            # a whole sequence even if the boop is short), -1 if there has been no boop yet
            program["iBoopTime"].value = float(time.time() - self.last_boop_start) if self.last_boop_start is not None else -1.0

        # Update custom uniforms (with smooth interpolation if transitioning)
        boop_blend = self._current_boop_blend()
        external_color_blend = self._current_external_color_blend()
        frozen = shader_obj.get("frozen_uniforms")
        if frozen is not None:
            # outgoing shader: its own values, the live state belongs to the incoming one
            state = dict(state)
            state["uniforms"], state["rainbow_uniforms"], state["external_color_uniforms"] = frozen
            state["uniform_transition_start"] = None
        transitioning = state["uniform_transition_start"] is not None
        if transitioning:
            elapsed = time.time() - state["uniform_transition_start"]
            alpha = min(1.0, elapsed / state["uniform_transition_duration"])
            # Smoothstep easing
            alpha = alpha * alpha * (3.0 - 2.0 * alpha)
        phase_names = shader_obj.get("phase_names")
        if phase_names is None:                                 # once per program: the integrals it asks for
            phase_names = shader_obj["phase_names"] = self._phase_requests(program)
        effective_values = {}
        for uniform_name, uniform_value in state["uniforms"].items():
            if uniform_name not in program and uniform_name not in phase_names["inputs"]:
                continue
            try:
                effective = uniform_value
                if transitioning and uniform_name in state["uniforms_from"]:
                    effective = self._lerp_uniform(state["uniforms_from"][uniform_name], uniform_value, alpha)
                if boop_blend > 0.0 and uniform_name in state["rainbow_uniforms"]:
                    override = self._rainbow_uniform_value(state["rainbow_uniforms"][uniform_name])
                    if override is not None:
                        effective = self._lerp_uniform(effective, override, boop_blend)
                ext_blend = self._external_color_blend_for_uniform(state, uniform_name, boop_blend, external_color_blend)
                if ext_blend > 0.0 and uniform_name in state["external_color_uniforms"]:
                    override = self._external_color_uniform_value(state["external_color_uniforms"][uniform_name])
                    if override is not None:
                        effective = self._lerp_uniform(effective, override, ext_blend)
                if uniform_name in program:
                    program[uniform_name].value = effective
                effective_values[uniform_name] = effective
            except Exception as e:
                print(f"[Renderer] Could not set uniform '{uniform_name}': {e}")
        clock = self._live_music_clock() if "bpm" in effective_values else None
        if clock is not None:                                   # the song's tempo
            effective_values["bpm"] = clock["bpm"]
            if "bpm" in program:
                program["bpm"].value = clock["bpm"]
        if phase_names["outputs"]:
            self._integrate_phases(shader_obj, program, phase_names["outputs"], effective_values)
        if clock is not None and "bpmPhase" in program:         # ... and its position: beats land on the music's
            phase = self._music_beats(clock, time.time()) * 60.0
            if not shader_obj.get("music_locked"):
                shader_obj["music_locked"] = True
                print(f"[Renderer] Music clock drives the animation on {display}", flush=True)
            shader_obj.setdefault("phases", {})["bpmPhase"] = phase
            program["bpmPhase"].value = phase
        if transitioning and elapsed >= state["uniform_transition_duration"]:
            state["uniform_transition_start"] = None
            state["uniforms_from"] = {}

        # Bind declared resources (audio, images, ...)
        for uniform_name, res in shader_obj.get("resources", {}).items():
            if uniform_name not in program:
                continue
            res_type = res["type"]
            unit = res["unit"]
            if res_type == "audio" and self.audio_texture:
                self.audio_texture.use(location=unit)
                program[uniform_name].value = unit
            elif res_type == "image" and res.get("texture"):
                res["texture"].use(location=unit)
                program[uniform_name].value = unit
            elif res_type == "video" and res.get("texture"):
                cached = self.video_cache.get(res["cache_key"])
                if cached:
                    now = time.monotonic()
                    if now - cached["last_decode"] >= cached["spf"]:
                        try:
                            frame = next(cached["frames"])
                        except StopIteration:
                            cached["container"].seek(0)
                            cached["frames"] = cached["container"].decode(video=0)
                            frame = next(cached["frames"])
                        cached["texture"].write(frame.to_ndarray(format="rgba")[::-1].tobytes())
                        cached["last_decode"] = now
                cached["texture"].use(location=unit)
                program[uniform_name].value = unit

        if feedback_texture is not None and "prevFrame" in program:
            feedback_texture.use(location=self.FEEDBACK_TEXTURE_UNIT)
            program["prevFrame"].value = self.FEEDBACK_TEXTURE_UNIT

        # Render (fullscreen quad covers every pixel; clear already done for FBO path above)
        shader_obj["vao"].render(moderngl.TRIANGLE_STRIP)
        shader_obj["frame"] += 1

    # ------------------------------------------------------------------ frame composition
    # Each frame: (1) every offscreen pass (low-res FBOs, transitions, feedback, mirror source), then
    # (2) ONE pass on the screen, cleared first, drawing both displays. On the Pi 5 (tile-based V3D GPU),
    # going back and forth between FBOs and the screen reloads and stores the whole 1440x720 window each
    # time, which made render_scale < 1 cost more GPU than full resolution for light shaders.
    # Mirror mode: when both displays run the same shader with the same settings (only mirrorX may
    # differ), the shader runs once and the other display gets a copy (flipped if the shader uses mirrorX).

    def _bind_screen(self, viewport_x: int):
        self.ctx.screen.use()
        self.ctx.viewport = (viewport_x, 0, self.display_width, self.display_height)

    def _clear_screen(self):
        self.ctx.screen.use()
        self.ctx.viewport = (0, 0, self.total_width, self.total_height)
        self.ctx.clear(0.0, 0.0, 0.0, 1.0)

    def _blit(self, texture, viewport_x: int, flip: bool = False):
        self._bind_screen(viewport_x)
        texture.use(location=0)
        self.blit_program["tex"].value = 0
        self.blit_program["flipX"].value = 1.0 if flip else 0.0
        self.blit_vao.render(moderngl.TRIANGLE_STRIP)

    def _update_scale_change(self, display: str):
        state = self.shaders[display]
        if state["scale_changing"]:
            state["scale_change_frame_count"] += 1
            if state["scale_change_frame_count"] >= 5:
                state["scale_changing"] = False
                print(f"[Renderer] Scale change complete for {display}")
                # Load pending shader if any
                if state["pending"]:
                    shader_source, duration, target_scale, shader_name, resources = state["pending"]
                    state["pending"] = None
                    self.set_shader(
                        display, shader_source, duration, target_scale, shader_name, resources
                    )

    def _finish_transition(self, display: str):
        """Transition complete: the target shader becomes the current one."""
        state = self.shaders[display]
        if state["current"]:
            self._release_shader_resources(state["current"])
            state["current"]["vao"].release()
            state["current"]["program"].release()
            state["current"]["vbo"].release()
        state["current"] = state["target"]
        state["current_name"] = state["target_name"]
        state["target"] = None
        state["target_name"] = None
        state["transition_start"] = None
        # a shader that stays on screen follows the live uniforms again (it was only frozen if another
        # change arrived during its transition, and that change is not coming)
        if state["current"] is not None and state.get("queued") is None and state.get("pending") is None:
            state["current"].pop("frozen_uniforms", None)
        # Reset feedback ping-pong so the new current shader doesn't
        # inherit a stale previous-frame buffer from before the transition
        self.feedback_write_idx[display] = 0
        for fbo in self.feedback_fbos[display]:
            fbo.use()
            self.ctx.clear(0.0, 0.0, 0.0, 0.0)
        # Apply pending scale change
        if state["pending_scale"] is not None:
            print(f"[Renderer] Applying pending scale for {display}: {state['pending_scale']}")
            self._apply_scale_change(display, state["pending_scale"])
            state["pending_scale"] = None
        # Publish updated status after transition completes
        self.publish_shader_status()
        self.publish_uniform_status()
        self.publish_resource_status()
        # Start queued transition if one exists
        if state["queued"] is not None:
            queued_shader, queued_duration, queued_scale, queued_name, queued_resources = state["queued"]
            state["queued"] = None
            print(f"[Renderer] Starting queued transition for {display}")
            self.set_shader(
                display, queued_shader, queued_duration, queued_scale, queued_name, queued_resources
            )
        self.publish_shader_status()

    @staticmethod
    def _resource_signature(shader_obj) -> tuple:
        res = (shader_obj or {}).get("resources", {})
        return tuple(sorted(
            (name, r.get("type"), str(r.get("file") or r.get("cache_key") or ""))
            for name, r in res.items()
        ))

    def _mirror_mode(self):
        """'copy' / 'flip' when the right display's image can be reused for the left one, else None."""
        if self.mirror_setting == "off":
            return None
        L, R = self.shaders["left"], self.shaders["right"]
        if L["current"] is None or R["current"] is None:
            return None
        if L["current_name"] != R["current_name"] or L["target_name"] != R["target_name"]:
            return None
        if (L["target"] is None) != (R["target"] is None):
            return None
        if (L["transition_start"] is None) != (R["transition_start"] is None):
            return None
        if L["transition_start"] is not None and (
            abs(L["transition_start"] - R["transition_start"]) > 0.1
            or L["transition_duration"] != R["transition_duration"]
        ):
            return None
        if L["render_scale"] != R["render_scale"] or L["scale_changing"] or R["scale_changing"]:
            return None
        if (L["uniform_transition_start"] is None) != (R["uniform_transition_start"] is None):
            return None
        strip = lambda d: {k: v for k, v in d.items() if k != "mirrorX"}
        if strip(L["uniforms"]) != strip(R["uniforms"]) or strip(L["uniforms_from"]) != strip(R["uniforms_from"]):
            return None
        if L["rainbow_uniforms"] != R["rainbow_uniforms"] or L["external_color_uniforms"] != R["external_color_uniforms"]:
            return None
        for k in ("current", "target"):
            if L[k] is not None and self._resource_signature(L[k]) != self._resource_signature(R[k]):
                return None
        if L["uniforms"].get("mirrorX") == R["uniforms"].get("mirrorX"):
            return "copy"
        uses = ["mirrorX" in R[k]["program"] for k in ("current", "target") if R[k] is not None]
        if all(uses):
            return "flip"        # the shader mirrors itself through mirrorX: mirror the image instead
        if not any(uses):
            return "copy"        # mirrorX set in config but ignored by the shader: both sides are identical
        return None

    def _prepare_display(self, display: str, offscreen: bool = False):
        """Run this display's offscreen passes.
        Returns (composite, finalize): composite(viewport_x, flip) draws it on the screen (may be called
        twice in mirror mode), finalize() runs the end-of-frame bookkeeping. Either may be None."""
        state = self.shaders[display]
        self._update_scale_change(display)

        if state["transition_start"] is not None and state["target"] is not None:
            elapsed = time.time() - state["transition_start"]
            alpha = min(1.0, elapsed / state["transition_duration"])
            # Feedback-using shaders get a black fallback during transitions - true prev-frame
            # ping-pong resumes once the transition settles onto a single "current" shader.
            current_feedback = (
                self.feedback_fallback_texture
                if state["current"] and state["current"].get("uses_feedback")
                else None
            )
            target_feedback = (
                self.feedback_fallback_texture
                if state["target"] and state["target"].get("uses_feedback")
                else None
            )
            self.render_shader(display, state["current"], self.fbos[display][0], feedback_texture=current_feedback)
            self.render_shader(display, state["target"], self.fbos[display][1], feedback_texture=target_feedback)
            tex1 = self.fbos[display][0].color_attachments[0]
            tex2 = self.fbos[display][1].color_attachments[0]

            def composite(viewport_x, flip=False):
                self._bind_screen(viewport_x)
                bp = self.blend_program
                # every uniform is optional: the compiler drops the ones a transition does not use
                if "tex1" in bp: bp["tex1"].value = 0
                if "tex2" in bp: bp["tex2"].value = 1
                if "alpha" in bp: bp["alpha"].value = alpha
                if "resolution" in bp: bp["resolution"].value = (float(self.display_width), float(self.display_height))
                if "iTime" in bp:
                    bp["iTime"].value = float(elapsed)
                if "blurEnabled" in bp:
                    bp["blurEnabled"].value = 1.0 if self.blur_enabled else 0.0
                if "blurStrengthMax" in bp:
                    bp["blurStrengthMax"].value = self.blur_strength
                if "flipX" in bp:
                    bp["flipX"].value = 1.0 if flip else 0.0
                anchors = getattr(self, "transition_anchors", None) or ((0.0, 0.0, 0.15, 0.0),) * 2
                if "fromHex" in bp: bp["fromHex"].value = anchors[0]
                if "toHex" in bp: bp["toHex"].value = anchors[1]
                tex1.use(location=0)
                tex2.use(location=1)
                self.blend_vao.render(moderngl.TRIANGLE_STRIP)

            finalize = (lambda: self._finish_transition(display)) if alpha >= 1.0 else None
            return composite, finalize

        if not state["current"]:
            return None, None

        if state["current"].get("uses_feedback"):
            # Feedback shaders always render through the ping-pong buffers (can't sample the screen)
            write_idx = self.feedback_write_idx[display]
            read_idx = 1 - write_idx
            target_fbo = self.feedback_fbos[display][write_idx]
            read_texture = self.feedback_fbos[display][read_idx].color_attachments[0]
            self.render_shader(display, state["current"], target_fbo, feedback_texture=read_texture)
            self.feedback_write_idx[display] = read_idx
            tex = target_fbo.color_attachments[0]
            return (lambda viewport_x, flip=False: self._blit(tex, viewport_x, flip)), None

        if state["render_scale"] == 1.0 and not offscreen:
            # Full resolution, single use: render straight into the screen pass, no FBO, no copy
            def composite(viewport_x, flip=False):
                self._bind_screen(viewport_x)
                self.render_shader(display, state["current"])
            return composite, None

        # Low resolution (upscaled) or mirror source: render once offscreen, copy to the screen
        fbo = self.fbos[display][0]
        self.render_shader(display, state["current"], fbo)
        tex = fbo.color_attachments[0]
        return (lambda viewport_x, flip=False: self._blit(tex, viewport_x, flip)), None

    def _advance_without_render(self, display: str):
        """Mirror mode: keep the copied display's state in step (frames, uniform transitions,
        shader transitions) without running its shaders. Returns its finalize() or None."""
        state = self.shaders[display]
        self._update_scale_change(display)
        for k in ("current", "target"):
            if state[k] is not None:
                state[k]["frame"] += 1
        now = time.time()
        if state["uniform_transition_start"] is not None and (
            now - state["uniform_transition_start"] >= state["uniform_transition_duration"]
        ):
            state["uniform_transition_start"] = None
            state["uniforms_from"] = {}
        if state["transition_start"] is not None and state["target"] is not None:
            if now - state["transition_start"] >= state["transition_duration"]:
                return lambda: self._finish_transition(display)
        return None

    def render_frame(self):
        """Render both displays: offscreen passes first, then one screen pass."""
        mode = self._mirror_mode()
        if mode != self.mirror_active:
            print(f"[Renderer] Mirror mode: {mode or 'off (each display rendered separately)'}")
            self.mirror_active = mode

        if mode:
            composite, fin_right = self._prepare_display("right", offscreen=True)
            fin_left = self._advance_without_render("left")
            self._clear_screen()
            if composite:
                composite(self.display_width, False)
                composite(0, mode == "flip")
            finals = (fin_right, fin_left)
        else:
            comp_left, fin_left = self._prepare_display("left")
            comp_right, fin_right = self._prepare_display("right")
            self._clear_screen()
            if comp_left:
                comp_left(0, False)
            if comp_right:
                comp_right(self.display_width, False)
            finals = (fin_left, fin_right)

        self._read_events()

        for fin in finals:
            if fin:
                fin()

    def _read_events(self):
        """Shaders marked @events write their state into the bottom-left pixel of their image (never
        visible on a round screen): read it every other frame on the right display and hand it to the
        scene director (head + LED strips follow the shader)."""
        director = getattr(self, "scene_director", None)
        if director is None:
            return
        state = self.shaders["right"]
        cur = state.get("current")
        self._events_frame = getattr(self, "_events_frame", 0) + 1
        if (cur is not None and cur.get("events") and state["transition_start"] is None
                and state["render_scale"] == 1.0 and self._events_frame % 2 == 0):
            try:
                px = self.ctx.screen.read(viewport=(self.display_width, 0, 1, 1), components=4)
                director.on_events(state.get("current_name"), px[0] / 255.0, px[1] / 255.0, px[2] / 255.0)
            except Exception as e:
                print(f"[Renderer] event pixel: {e}")
        director.tick()

    def run(self):
        """Main render loop"""
        self.init_gl()
        self.init_mqtt()

        # Start audio capture (non-blocking, graceful if no mic)
        if not self.audio_capture.start():
            print(
                "[Renderer] No microphone found - audio-reactive shaders will show silence"
            )

        clock = pygame.time.Clock()

        print("[Renderer] Starting main loop")

        # Load default animation from config
        try:
            default_anim = self.config_loader.config.get(
                "default_animation", "aperture"
            )
            if default_anim in self.available_shaders:
                print(f"[Renderer] Loading default animation: {default_anim}")
                # Queue the default shader load
                shader_cmd = json.dumps(
                    {
                        "display": "both",
                        "name": default_anim,
                        "transition_duration": self.transition_duration
                    }
                )
                self.handle_shader_command(shader_cmd)
            else:
                print(
                    f"[Renderer] Default animation '{default_anim}' not found in config"
                )
        except Exception as e:
            print(f"[Renderer] Error loading default animation: {e}")

        while self.running:
            try:
                # Handle pygame events
                for event in pygame.event.get():
                    if event.type == pygame.QUIT:
                        print("[Renderer] Received pygame QUIT event")
                        self.running = False

                # Process queued commands (from MQTT thread) in main thread
                while not self.command_queue.empty():
                    try:
                        cmd = self.command_queue.get_nowait()
                        if cmd[0] == "transition_shader":
                            self._load_transition_shader(cmd[1])
                        elif cmd[0] == "shader":
                            _, display, shader_source, duration, scale, shader_name, resources = cmd
                            if display in ["left", "right"]:
                                self.set_shader(
                                    display, shader_source, duration, scale, shader_name, resources
                                )
                            elif display == "both":
                                self.set_shader(
                                    "left", shader_source, duration, scale, shader_name, resources
                                )
                                self.set_shader(
                                    "right", shader_source, duration, scale, shader_name, resources
                                )
                        elif cmd[0] == "resource":
                            _, display, resource_name, file = cmd
                            self._apply_resource_command(display, resource_name, file)
                    except Exception as cmd_error:
                        print(f"[Renderer] Error processing command: {cmd_error}")

                # Update audio texture with latest FFT data
                if self.audio_texture and self.audio_capture.available:
                    self.audio_texture.write(self.audio_capture.get_texture_data())

                # Performance optimization: skip rendering when executable or video is running
                if not self.exec_running and not self.video_running:
                    # Render both displays
                    self.render_frame()

                    # Swap buffers
                    pygame.display.flip()
                else:
                    # When executable or video is running, just clear the screen to black
                    # This saves significant GPU/CPU resources
                    self.ctx.clear(0.0, 0.0, 0.0, 1.0)  # Clear to black
                    pygame.display.flip()

                if self.vsync:
                    clock.tick()  # vsync handles frame pacing
                else:
                    clock.tick(60)

                # Track FPS
                self.fps_counter += 1

                # Publish FPS data periodically
                if time.time() - self.last_fps_publish >= self.fps_publish_interval:
                    self.publish_fps_data()
            except Exception as e:
                print(f"[Renderer] Error in main loop: {e}")
                import traceback

                traceback.print_exc()
                # Don't exit on errors, just log and continue
                time.sleep(0.1)

        print("[Renderer] Shutting down")

        # Cleanup
        self.audio_capture.stop()

        if self.mqtt_client:
            self.mqtt_client.loop_stop()
            self.mqtt_client.disconnect()

        pygame.quit()


if __name__ == "__main__":
    print("=" * 60)
    print("Protosuit Renderer")
    print("=" * 60)

    renderer = Renderer()
    renderer.run()
