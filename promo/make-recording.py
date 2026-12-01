#!/usr/bin/env python3
"""Builds promo/recording.json from the log of a self-check run in CI: the questions the real
model was asked, what it answered, how long it took and where it pointed. The demo recorder
replays exactly this (see src/main/brain-replay.js).

    python3 promo/make-recording.py "<job log>.txt" [variant] > promo/recording.json
"""
import json, re, sys

QUESTIONS = {
    'dialog': '这个提示是什么意思？接下来该点哪个按钮？',
    'prices': '哪个更便宜？',
    'table': '哪个季度的销售额最高？',
    'code': '哪一行有问题？',
    'cancel': '我不想重试了，应该点哪里？',
    'price': '这台电脑多少钱？',
    'cell': '第二季度的销售额是多少？',
    'name': '这款电脑叫什么名字？',
}
log, variant = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'default')
text = open(log, encoding='utf-8', errors='replace').read()
body = '\n'.join(re.sub(r'^\S+Z ', '', line) for line in text.split('\n'))
report = json.loads(re.search(r'SELFTEST (\{.*?\n\})', body, re.S).group(1))
installed = next(r['detail'] for r in report['results'] if r['name'] == 'local model is installed')
cases = []
for r in report['results']:
    m = re.match(r'real model(?: \[(\w+)\])?: (\w+)$', r['name'])
    if not m or m.group(2) not in QUESTIONS or (m.group(1) or 'default') != variant:
        continue
    c = json.loads(r['detail'])
    handles = sorted({p['ref'] for p in c['points'] if p.get('ref')} | set(re.findall(r'@\d+', c['answer'])), key=lambda h: int(h[1:]))
    point = next((p for p in c['points'] if 'x' in p), None)
    cases.append({
        'case': c['case'], 'question': QUESTIONS[c['case']], 'answer': c['answer'],
        'first_ms': c['first_ms'], 'answer_ms': c['answer_ms'], 'locate_ms': c['locate_ms'], 'passes': c['passes'],
        'handles': handles, 'point': {'x': point['x'], 'y': point['y'], 'label': ''} if point else None,
        'answer_matches': c['answer_matches'], 'point_hit': c['point_hit'],
    })
print(json.dumps({
    'model': 'Qwen3.5-0.8B + 指针适配器' if 'adapter present' in installed and variant == 'default' else 'Qwen3.5-0.8B',
    'source': f"self-check on {report['platform']} {report['arch']} in CI ({installed})",
    'offset': {'x': 1, 'y': 20},
    'cases': cases,
}, ensure_ascii=False, indent=1))
