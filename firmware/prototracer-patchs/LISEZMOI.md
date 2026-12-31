# Modifications du firmware de la Teensy (ProtoTracer), pas encore publiées

:warning: Ces patchs partent du commit 94c2742 de lululombard/ProtoTracer, qui n'est PAS encore sur GitHub. Le
sous-module `firmware/prototracer` pointe toujours sur aba283b, et les patchs ne s'y appliquent pas. Les
modifications faites sur le proto depuis 94c2742 (26 commits de la branche `miggy-b4-test`) sont ici en patchs.
Dernier : 0026 (2026-12-19), la recherche d'une LED voisine s'arrête au bord du panneau (elle lisait hors du tableau : le halo de PUMP allumait en rouge les LED du bord). 0025 (2026-12-06) : PUMP devient un coup de lumière (le visage s'éclaire et gonfle d'un halo, plus de zoom). 0024 : couleur BLACK totalement opaque (0023 : ANGRY sans rouge forcé, SAD sans facettes forcées, SMUG sans croc, détails blancs qui suivent la couleur).

Pour les remettre sur une copie fraîche :

    cd firmware/prototracer
    git checkout 94c274247c81fda65cc61ae05019f4a467b162c4
    git checkout -b miggy-b4-test
    git am ../prototracer-patchs/00*.patch
