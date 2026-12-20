// Run with Node 24+. Compares the live patch sections and plates to the reviewed edition.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const evidence = JSON.parse(await readFile(new URL('source-digests.json', import.meta.url), 'utf8'));
const hash = (data) => createHash('sha256').update(data).digest('hex');
function plainText(node) {
  return (node.text ?? '') + (node.content ?? []).map(plainText).join('');
}
function imageUrls(node) {
  if (node.type === 'image') return [node.attrs.src.trim()];
  return (node.content ?? []).flatMap(imageUrls);
}
async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}

for (const post of evidence.posts) {
  const { data } = await (await get(post.url)).json();
  assert.equal(data.locale, post.locale);
  const urls = new Set(imageUrls(data.content));
  for (const plate of evidence.images) assert.ok(urls.has(plate.url), plate.url);
  let section = '';
  const sections = new Map();
  for (const node of data.content.content) {
    if (node.type === 'heading' && node.attrs.level === 2) section = plainText(node);
    if (Object.hasOwn(post.sections, section)) {
      if (!sections.has(section)) sections.set(section, []);
      sections.get(section).push(plainText(node));
    }
  }
  for (const [name, expected] of Object.entries(post.sections)) {
    assert.equal(hash(sections.get(name).join('\n')), expected, `${post.locale} ${name} changed`);
  }
  console.log(`${post.locale}: reviewed sections and all plate URLs match`);
}
for (const plate of evidence.images) {
  const local = await readFile(
    new URL('../../../public/data/ascendancy-preview/' + plate.asset, import.meta.url),
  );
  assert.equal(hash(local), plate.assetSha256, plate.asset);
  assert.equal(hash(Buffer.from(await (await get(plate.url)).arrayBuffer())), plate.sourceSha256, plate.url);
  console.log(`${plate.asset}: source PNG and shipped WebP match reviewed hashes`);
}
