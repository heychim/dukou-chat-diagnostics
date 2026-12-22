// Make an offline copy of the demo. No server, package installation or network.
import {readFileSync, writeFileSync} from 'node:fs';
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
function embed(source) {
  return source.replace(/from '(\.\/[a-z]+\.mjs)'/g, (_, name) => {
    const code = Buffer.from(embed(read(name))).toString('base64');
    return "from 'data:text/javascript;base64," + code + "'";
  });
}
const html = embed(read('demo.html')).replace('<link rel="stylesheet" href="./style.css">',
  () => '<style>' + read('style.css') + '</style>');
if (process.argv[2]) writeFileSync(process.argv[2], html, {flag:'wx'});
else process.stdout.write(html);
