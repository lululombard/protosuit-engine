# Shader maker (shader-maker)

A page where you build fin animations by stacking shapes, dragging them around and telling them what to follow (the bass, the beat, a boop). It writes a normal `.glsl` file and its `config.yaml` entry, so the engine doesn't know the difference.

You don't need maths. The code is right there under the picture if you want it, and you can edit it.

## Starting it

From the root of the repo:

```bash
python3 tools/shader-maker/server.py --open
```

That opens http://localhost:8770, reads the animations of this checkout, and saves into it. It needs Python 3.9 or newer and nothing else.

You can also double-click `index.html`. No server then, so you pick the files yourself and saving is a download. Fine for a quick look, annoying for real work.

## Making your first animation

- Pick a starting point. Hex beacon is a good one
- Click a layer in the list, then drag it on the left fin
- Pull its sliders. "+ follow" next to one is how a size follows the low sounds or a boop
- Hold Boop (or the B key) and see what it does. The test music is already playing on mute, the speaker button lets you hear it
- Save. It asks for a name and shows you what it's about to write before it writes it

The (i) at the top right has the rest, including the words you can use in your own code.

## Understanding the page

- The two circles are the fins. Everything the suit sends to a shader is faked: time, boops, sound, tempo, the suit colour, the visor face, the sensors
- A sound file is a lot louder than what the microphone hears, so the page turns the gain down for it. On the suit you do that yourself, with Audio Gain in the web UI
- The layer at the top of the list is drawn in front
- The code of the selected layer is under the picture. The sliders are the named numbers at the top of that code, so moving one or typing in the other is the same thing
- If you rewrite a layer by hand, the tool stops touching it. It keeps its sliders, and there's a button to go back
- A suit slider is a number that lives in `config.yaml` instead of the `.glsl`. It shows up in the web UI, so you can change it while you're suited up
- Checks lists what the suit would trip over, often with a button that fixes it

## Opening the animations we already have

All of them open. The ones written by hand have no layers, so you get the fins, the sliders and the code.

If an animation needs a picture that isn't in git, you get a grey stand-in and a button to hand over the file.

## Getting it on the suit

- Get the checkout on the Pi the way you usually do
- Press Reload Config in the web UI, or restart the renderer
- Pick the animation in the web UI

Editing a `.glsl` that's already on screen isn't enough, the renderer only reads the file again when you switch to another animation and back.

:warning: Update the WHOLE checkout on the Pi, not only your `.glsl`. A suit that's still on the older renderer does sound and colours, but not boops, spinning, the tempo, trails or pictures. A new animation loads fine on it, those parts just stand still or look wrong. The page warns you when the checkout it reads has the older one.

If you made sound animations for the older renderer, open them once and press the button in Checks. The newer one doesn't listen as high, so without it they look at the wrong pitches.

## Finding your old version back

`backups/` gets a copy of every file right before it's overwritten.

:warning: The copies of `config.yaml` in there have your PASSWORDS in them. The folder isn't in git, so don't zip it up and send it to someone.

## Where things are

- `js/suit-state.js` and `js/suit-gl.js` are the pretend suit, they do what `engine/renderer/renderer.py` does. If the renderer changes, they have to follow
- `js/audio.js` is the same thing for `engine/renderer/audio_capture.py`
- `js/kit.js` and `js/blocks.js` are the shapes and patterns, and the GLSL they turn into
- `js/starters.js` has the ready made ones you can start from
- `js/doc.js` reads and edits the `.glsl` text, `js/config.js` does the same for `config.yaml`
- `server.py` is the local server. It only listens on this computer, and it never sends the parts of `config.yaml` that hold passwords

No build step, no npm, no framework. Edit a file and reload.

## Running the tests

```bash
tools/shader-maker/tests/run.sh
```

You need Node and `glslangValidator` (`brew install glslang` or `apt install glslang-tools`). If you don't have the second one, put `SM_SKIP_GLSLANG=1` in front and it skips what needs it.

## What it can't do

- Tell you how fast an animation runs on the Pi. Your laptop is lying to you
- Play on the suit while you're still working on it, you have to save and reload
- Show the transition from one animation to the next
- Give layers to an animation that was written by hand
- Match the suit's screens exactly. The colours are whatever your monitor thinks they are

We haven't run one of its animations on the real suit yet. If something looks different there, it's the pretend suit that needs fixing.
