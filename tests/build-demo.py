# Build a single-file demo (no server needed): python3 tests/build-demo.py  ->  dist/demo.html
import base64, os, subprocess
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); pub = root + '/public/'
os.makedirs(root + '/dist', exist_ok=True)
subprocess.run(['npx', 'esbuild', pub + 'app.js', '--bundle', '--format=iife', '--minify', '--target=es2020', '--outfile=' + root + '/dist/bundle.js'], check=True, cwd=root)
html = open(pub + 'index.html').read(); css = open(pub + 'app.css').read(); js = open(root + '/dist/bundle.js').read()
icon = 'data:image/svg+xml;base64,' + base64.b64encode(open(pub + 'icon.svg', 'rb').read()).decode()
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '').replace('<link rel="apple-touch-icon" href="icon-192.png">\n', '')
html = html.replace('href="icon.svg"', 'href="' + icon + '"').replace('src="icon.svg"', 'src="' + icon + '"')
html = html.replace('<link rel="stylesheet" href="app.css">', '<style>\n' + css + '\n</style>')
html = html.replace('<title>Budget de la maison</title>', '<title>Budget de la maison — démo</title>')
js = js.replace('src="icon.svg"', 'src="' + icon + '"').replace('</script', '<\\/script')
html = html.replace('<script type="module" src="app.js"></script>', '<script>window.BUDGET_DEMO=true;try{window.confirm=()=>true}catch(e){}</script>\n<script>\n' + js + '\n</script>')
open(root + '/dist/demo.html', 'w').write(html); os.remove(root + '/dist/bundle.js')
print('dist/demo.html', len(html) // 1024, 'KB')
