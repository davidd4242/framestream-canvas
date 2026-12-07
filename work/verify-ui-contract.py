from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import re
import subprocess
import sys


WORK = Path(__file__).resolve().parent
RELIGHT_ACTIONS = {'relight-open', 'relight-generate'}


class ShellParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.elements = {}
        self.ids = Counter()
        self.actions = set()
        self.button = None
        self.unnamed_buttons = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if identifier := attrs.get('id'):
            self.ids[identifier] += 1
            self.elements[identifier] = (tag, attrs)
        if action := attrs.get('data-action'):
            self.actions.add(action)
        if tag == 'button':
            self.button = [attrs, []]

    def handle_data(self, text):
        if self.button:
            self.button[1].append(text)

    def handle_endtag(self, tag):
        if tag != 'button' or not self.button:
            return
        attrs, fragments = self.button
        if not any(attrs.get(name) for name in ('aria-label', 'aria-labelledby', 'title')) and not ''.join(fragments).strip():
            self.unnamed_buttons.append(attrs.get('data-action', '<no action>'))
        self.button = None


def verify(directory):
    source = (directory / 'shell.html').read_text()
    script = (directory / 'ui.js').read_text()
    styles = (directory / 'styles.css').read_text()
    shell = ShellParser()
    shell.feed(source)
    shell.close()

    for slot in ('STYLES', 'DEMO', 'GRAPH', 'RUNTIME', 'UI'):
        assert source.count(f'/* {slot} */') == 1, f'expected one {slot} build slot'
    assert [source.index(f'/* {slot} */') for slot in ('DEMO', 'GRAPH', 'RUNTIME', 'UI')] == sorted(
        source.index(f'/* {slot} */') for slot in ('DEMO', 'GRAPH', 'RUNTIME', 'UI')
    ), 'build slots out of order'
    assert not shell.ids - Counter(shell.ids.keys()), f'duplicate shell IDs: {shell.ids}'
    assert not shell.unnamed_buttons, f'unnamed shell buttons: {shell.unnamed_buttons}'

    dom_ids = set(shell.ids) | set(re.findall(r'\bid="([\w-]+)"', script))
    used_ids = set(re.findall(r"\$\('#([\w-]+)'\)", script))
    assert not used_ids - dom_ids, f'JS refers to missing IDs: {used_ids - dom_ids}'
    handlers = set(re.findall(r"\bcase '([\w-]+)'\s*:", script))
    assert not shell.actions - handlers, f'shell actions without handler cases: {shell.actions - handlers}'
    template_actions = set(re.findall(r'''\bdata-action=["']([\w-]+)["']''', script))
    relight_actions = RELIGHT_ACTIONS & (shell.actions | template_actions)
    assert relight_actions <= handlers, f'relight actions without handler cases: {relight_actions - handlers}'

    runtime = (WORK / 'runtime.js').read_text(encoding='utf-8')
    preview = (WORK.parent / 'outputs' / 'preview-canvas.py').read_text(encoding='utf-8')
    assert re.search(r"\blocalCanvasUrl\('/relight',", runtime), 'runtime must use the local /relight endpoint'
    assert re.search(r'if endpoint == "/relight":\s+post_relight\(self, query_string\)', preview), 'missing POST /relight handler'

    expected_tags = {'app': 'div', 'nodes': 'div', 'edges': 'svg', 'dialog': 'dialog', 'file-input': 'input', 'canvas-demo': 'script'}
    for name, tag in expected_tags.items():
        assert name in shell.elements and shell.elements[name][0] == tag, f'expected #{name} to be {tag}'
    assert shell.elements['file-input'][1].get('type') == 'file', 'upload control needs file input type'
    assert shell.elements['canvas-demo'][1].get('type') == 'application/json', 'demo needs JSON script type'
    assert not re.search(r'<script[^>]+\bsrc\s*=|<link[^>]+\brel="stylesheet"|@import\b|url\([\s\'"]*https?://', source + '\n' + styles, re.I), 'offline build depends on an external script or stylesheet'

    subprocess.run(['node', '--check', str(directory / 'ui.js')], check=True)
    print(f'{directory}: {len(shell.ids)} unique shell IDs, {len(shell.actions)} wired shell commands, {len(used_ids)} resolved JS ID selectors, 5 build slots, offline assets, valid JavaScript.')


if __name__ == '__main__':
    directory = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'antigravity'
    verify(directory)
