import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const webRequire = createRequire(new URL('../apps/web/package.json', import.meta.url));
const sharp = createRequire(webRequire.resolve('next/package.json'))('sharp');
const directory = new URL('../apps/web/public/media/', import.meta.url);
const sources = [
  {
    file: 'conference.webp',
    id: '1561489396-888724a1543d',
    author: 'Evangeline Shaw',
    page: 'https://unsplash.com/photos/people-in-conference-nwLTVwb7DbU',
  },
  {
    file: 'workshop.webp',
    id: '1517245386807-bb43f82c33c4',
    author: 'Headway',
    page: 'https://unsplash.com/photos/5QgIuuBxKwM',
  },
  {
    file: 'networking.webp',
    id: '1515187029135-18ee286d815b',
    author: 'Antenna',
    page: 'https://unsplash.com/photos/cw-cj_nFa14',
  },
];
const entries = await Promise.all(
  sources.map(async (source) => {
    const download =
      'https://images.unsplash.com/photo-' + source.id + '?auto=format&fit=max&w=1400&q=80&fm=jpg';
    const response = await fetch(download, { signal: AbortSignal.timeout(30000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
      throw new Error('Unable to download ' + source.file);
    const original = Buffer.from(await response.arrayBuffer());
    const image = await sharp(original)
      .resize({ width: 1400, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    const metadata = await sharp(image).metadata();
    const blur = await sharp(image).resize({ width: 16 }).webp({ quality: 35 }).toBuffer();
    await writeFile(new URL(source.file, directory), image);
    console.log(source.file + ': ' + image.length + ' bytes');
    return {
      ...source,
      download,
      license: 'https://unsplash.com/license',
      width: metadata.width,
      height: metadata.height,
      bytes: image.length,
      sha256: createHash('sha256').update(image).digest('hex'),
      blurDataURL: 'data:image/webp;base64,' + blur.toString('base64'),
    };
  }),
);
const previous = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'));
const files = new Set(entries.map((entry) => entry.file));
await writeFile(
  new URL('manifest.json', directory),
  JSON.stringify([...previous.filter((entry) => !files.has(entry.file)), ...entries], null, 2) +
    '\n',
);
