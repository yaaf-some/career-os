"""Split the repository's actual migrations using SQLite statement completeness."""
import hashlib
import json
import pathlib
import re
import sqlite3
import sys

root = pathlib.Path(sys.argv[1])
files = sorted(root.glob('*.sql'))
assert files and all(p.is_file() and not p.is_symlink() and re.fullmatch(r'\d{4}_[a-z0-9_]+\.sql', p.name) for p in files)
result = []
for file in files:
    raw = file.read_bytes()
    statements, buf = [], ''
    for char in raw.decode('utf-8'):
        buf += char
        if char == ';' and sqlite3.complete_statement(buf):
            statements.append(buf.strip())
            buf = ''
    if re.sub(r'(?m)^\s*--.*$', '', buf).strip() or not statements:
        raise ValueError(f'Incomplete migration {file.name}')
    result.append({'file': file.name, 'sha256': hashlib.sha256(raw).hexdigest(), 'statements': statements})
print(json.dumps(result))
