#!/usr/bin/env python3
"""Wrap page.html (the page body, as it is published) into index.html, a complete document
for any static host. Run after editing page.html:  python3 tools/make_index.py"""
import os

here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
body = open(os.path.join(here, 'page.html'), encoding='utf-8').read()
doc = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
       '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
       '<style>:root{padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0}'
       'img{max-width:100%}[hidden]{display:none!important}</style>\n</head>\n<body>\n'
       + body + '</body>\n</html>\n')
open(os.path.join(here, 'index.html'), 'w', encoding='utf-8').write(doc)
print('index.html written,', len(doc), 'bytes')
