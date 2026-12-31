p = "ProtogenProjectTemplate.cpp"
s = open(p).read()
def rep(a, b):
    global s
    assert s.count(a) == 1, a
    s = s.replace(a, b)
rep('static volatile bool pixDumpRequested = false;   // set by the USB "PIXDUMP" command',
    'static volatile bool pixDumpRequested = false;   // set by the USB "PIXDUMP" command\nstatic volatile uint8_t pixDumpCamera = 0;       // "PIXDUMP1": camera 1 (left panel)')
rep('''                pixDumpRequested = true;''', '''                pixDumpCamera = (cmd[7] == '1') ? 1 : 0;
                pixDumpRequested = true;''')
rep('''        IPixelGroup* pg = cameras->GetCameras()[0]->GetPixelGroup();''',
    '''        IPixelGroup* pg = cameras->GetCameras()[pixDumpCamera < cameras->GetCameraCount() ? pixDumpCamera : 0]->GetPixelGroup();''')
open(p, "w").write(s)
print("patched")
