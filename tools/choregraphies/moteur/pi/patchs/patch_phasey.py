p = "PhaseOffsetY.cpp"
s = open(p).read()
def rep(a, b):
    global s
    assert s.count(a) == 1, a
    s = s.replace(a, b)
rep('''    RGBColor* pixelColors = pixelGroup->GetColors();
''', '''    // read the untouched image, write into the buffer, then copy back (2026-12-03): written in place, the left
    // panel (pixels walked top to bottom) copied the black of its top row downwards and went fully dark
    RGBColor* pixelColors = pixelGroup->GetColors();
    RGBColor* colorBuffer = pixelGroup->GetColorBuffer();
''')
for ch in "RGB":
    rep(f'''        if (valid{ch})
            pixelColors[i].{ch} = pixelColors[index{ch}].{ch};
        else
            pixelColors[i].{ch} = 0;''', f'''        if (valid{ch})
            colorBuffer[i].{ch} = pixelColors[index{ch}].{ch};
        else
            colorBuffer[i].{ch} = 0;''')
rep('''            colorBuffer[i].B = 0;
    }
}''', '''            colorBuffer[i].B = 0;
    }

    for (uint16_t i = 0; i < pixelGroup->GetPixelCount(); i++) {
        pixelColors[i].R = colorBuffer[i].R;
        pixelColors[i].G = colorBuffer[i].G;
        pixelColors[i].B = colorBuffer[i].B;
    }
}''')
open(p, "w").write(s)
print("patched")
