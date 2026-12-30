#!/usr/bin/env python3
"""Atualiza e compila as traduções de uma extensão.

Uso: ferramentas/traduzir.py
Extrai as frases do código, atualiza po/pt.po e po/es.po, compila os .mo e lista
o que falta traduzir. Traduza no .po e rode de novo.
"""
import subprocess
import sys
from pathlib import Path

name = "ondas"
folder = Path(__file__).resolve().parent.parent / f"{name}@victorhumberto01.github.io"


def run(*command):
    return subprocess.run(command, cwd=folder, check=True, capture_output=True, text=True).stdout


sources = sorted(str(p.relative_to(folder)) for p in folder.rglob("*.js"))
run("xgettext", "--from-code=UTF-8", "-L", "JavaScript", "-k_", "-kngettext:1,2", "--no-wrap",
    "-o", f"po/{name}.pot", *sources)
for language in ("pt", "es"):
    po = f"po/{language}.po"
    run("msgmerge", "-q", "--no-fuzzy-matching", "--no-wrap", "-U", "--backup=none", po, f"po/{name}.pot")
    run("msgattrib", "--no-obsolete", "--no-wrap", po, "-o", po)
    run("msgfmt", po, "-o", f"locale/{language}/LC_MESSAGES/{name}.mo")
    missing = [line for line in run("msgattrib", "--untranslated", "--no-wrap", po).splitlines()
               if line.startswith("msgid ") and line != 'msgid ""']
    print(f"{language}: {len(missing)} sem tradução", *missing, sep="\n  ")
