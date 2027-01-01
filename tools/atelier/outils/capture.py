#!/usr/bin/env python3
"""Captures d'un essai de l'atelier (pour voir ce qu'on a écrit avant de le montrer).

    python3 capture.py 01-embleme-vivant --t 0,3,3.6,4.2 [--boop 10] [--seul C] [--tft] [--sortie dossier]

Il faut le serveur de l'atelier lancé (http://localhost:8766) et Playwright pour Python (avec un Chromium :
`pip install playwright`, puis `playwright install chromium`, ou un Chromium déjà présent passé par --chrome).
Une image par instant : les écrans de toutes les variantes côte à côte (<sortie>/<essai>-t<instant>.png).
"""
import argparse
import asyncio
import glob
import os

from playwright.async_api import async_playwright


async def principal(a):
    os.makedirs(a.sortie, exist_ok=True)
    url = "%s/?essai=%s&pause=1" % (a.serveur, a.essai)
    if a.boop is not None:
        url += "&boop=%s" % a.boop
    if a.seul:
        url += "&seul=" + a.seul
    if a.tft:
        url += "&tft=1"
    chrome = a.chrome or next(iter(glob.glob(os.path.expanduser(
        "~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell"))), None)
    async with async_playwright() as p:
        nav = await p.chromium.launch(executable_path=chrome, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = await nav.new_page(viewport={"width": 1400, "height": 1100})
        erreurs = []
        page.on("console", lambda m: erreurs.append(m.text) if m.type == "error" else None)
        await page.goto(url)
        await page.wait_for_function("window.atelier && window.atelier.pret", timeout=60000)
        ko = await page.evaluate("[...document.querySelectorAll('.erreur')].filter(e => !e.hidden).map(e => e.textContent)")
        for e in ko + erreurs:
            print("ERREUR :", e)
        for t in [float(x) for x in a.t.split(",")]:
            await page.evaluate("t => atelier.vaA(t)", t)
            await page.wait_for_timeout(120)
            f = os.path.join(a.sortie, "%s-t%06.2f.png" % (a.essai, t))
            await page.locator("#variantes").screenshot(path=f)
            print(f)
        await nav.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("essai")
    ap.add_argument("--t", default="0,2,4,6")
    ap.add_argument("--boop", type=float)
    ap.add_argument("--seul")
    ap.add_argument("--tft", action="store_true")
    ap.add_argument("--sortie", default="captures")
    ap.add_argument("--serveur", default="http://localhost:8766")
    ap.add_argument("--chrome")
    asyncio.run(principal(ap.parse_args()))
