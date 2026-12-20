"""Index bilingual equipment page slugs and keep spellings present in official Trade2.

The two localized Trade2 lists have no stable item IDs. They may contain different
numbers of items. Only a shared PoE2DB item slug, kind, and matching Trade2 class
can establish a pair. Unresolved names remain in English in the offline catalog.
"""
import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, unquote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'scripts' / 'data' / 'craft-item-names.json'
GROUPS = {'armour', 'accessory', 'weapon', 'jewel', 'flask'}
PAGES = (
    'Wands Sceptres Staves Quarterstaves Bows Crossbows Spears Daggers Flails Claws '
    'One_Hand_Swords One_Hand_Axes One_Hand_Maces Two_Hand_Swords Two_Hand_Axes Two_Hand_Maces '
    'Traps Talismans Quivers Shields Bucklers Foci Gloves Boots Body_Armours Helmets '
    'Amulets Rings Belts Life_Flasks Mana_Flasks Charms Jewels Unique_item'
).split()


class ItemLinks(HTMLParser):
    def __init__(self, lang):
        super().__init__()
        self.prefix = '/' + lang + '/'
        self.slug = None
        self.kind = None
        self.field = None
        self.names = defaultdict(set)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = set(attrs.get('class', '').split())
        if tag == 'a':
            self.slug = None
            self.kind = None
            self.field = None
            href = attrs.get('href', '').removeprefix(self.prefix)
            if not href or any(c in href for c in '/?#:'):
                return
            if 'whiteitem' in classes or 'UniqueItem' in classes:
                self.slug = unquote(href)
                self.kind = 'bases' if 'whiteitem' in classes else 'uniques'
        elif tag == 'span' and self.kind == 'uniques':
            if 'uniqueName' in classes:
                self.field = 'uniques'
            elif 'uniqueTypeLine' in classes:
                self.field = 'bases'

    def handle_endtag(self, tag):
        if tag == 'a':
            self.slug = self.kind = self.field = None
        elif tag == 'span':
            self.field = None

    def handle_data(self, data):
        label = data.strip()
        if not self.slug or not label:
            return
        if self.kind == 'bases':
            self.names[('bases', self.slug, 'base')].add(label)
        elif self.field:
            self.names[(self.field, self.slug, 'unique')].add(label)


def fetch(url):
    req = Request(url, headers={'User-Agent': 'WraeclastLedger public item dictionary sync'})
    with urlopen(req, timeout=30) as resp:
        return resp.read().decode('utf-8')


def trade_names(host):
    groups = json.loads(fetch(f'https://{host}/api/trade2/data/items'))['result']
    names = {'bases': defaultdict(set), 'uniques': defaultdict(set)}
    titles = defaultdict(set)
    for group in groups:
        if group['id'] not in GROUPS:
            continue
        for row in group['entries']:
            names['bases'][row['type']].add(group['id'])
            if row.get('flags', {}).get('unique') and row.get('name'):
                name = row['name']
                names['uniques'][name].add(group['id'])
                titles[name].add(name)
                if row.get('text'):
                    titles[row['text']].add(name)
    return names, titles


def links(page, lang):
    parser = ItemLinks(lang)
    parser.feed(fetch(f'https://poe2db.tw/{lang}/{page}'))
    return parser.names


class PageMeta(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}

    def handle_starttag(self, tag, attrs):
        if tag == 'meta':
            item = dict(attrs)
            self.meta[item.get('property')] = item.get('content')


def unique_page(lang, slug):
    parser = PageMeta()
    try:
        parser.feed(fetch(f'https://poe2db.tw/{lang}/{slug}'))
    except HTTPError as error:
        if error.code == 404:
            return {}
        raise
    return parser.meta


def main():
    with ThreadPoolExecutor(max_workers=3) as pool:
        (en, en_titles), (ko, ko_titles) = pool.map(trade_names, ['www.pathofexile.com', 'poe.kakaogames.com'])
        def page_pairs(page):
            left, right = links(page, 'us'), links(page, 'kr')
            for key, labels in left.items():
                kind = key[0]
                valid_en = [s for s in labels if s in en[kind]]
                valid_ko = [s for s in right.get(key, ()) if s in ko[kind]]
                if len(valid_en) == len(valid_ko) == 1 and en[kind][valid_en[0]] & ko[kind][valid_ko[0]]:
                    yield kind, valid_en[0], valid_ko[0]

        pairs = {'bases': defaultdict(set), 'uniques': defaultdict(set)}
        for batch in pool.map(lambda page: list(page_pairs(page)), PAGES):
            for kind, name, translation in batch:
                pairs[kind][name].add(translation)

        # Older uniques can disappear from the listing while keeping their individual page.
        # Use titles only when both localizations resolve the same slug AND the same artwork.
        catalog = json.loads((ROOT / 'public/data/poe2-craft-db.json').read_text(encoding='utf8'))
        missing = {u['nameEn'] for u in catalog['uniques'] if u['nameEn'] in en['uniques'] and u['nameEn'] not in pairs['uniques']}
        def legacy_pair(name):
            slug = quote(name.replace("'", '').replace(' ', '_'), safe='')
            left, right = unique_page('us', slug), unique_page('kr', slug)
            art = left.get('og:image') or ''
            if '/Uniques/' not in art or right.get('og:image') != art:
                return None
            if en_titles.get(left.get('og:title')) != {name}:
                return None
            ko_names = ko_titles.get(right.get('og:title'), set())
            if len(ko_names) != 1:
                return None
            ko_name = next(iter(ko_names))
            return (name, ko_name) if en['uniques'][name] & ko['uniques'][ko_name] else None

        for pair in pool.map(legacy_pair, sorted(missing)):
            if pair:
                pairs['uniques'][pair[0]].add(pair[1])

    verified = {kind: {en: next(iter(names)) for en, names in sorted(rows.items()) if len(names) == 1}
                for kind, rows in pairs.items()}
    if len(verified['bases']) < 400 or len(verified['uniques']) < 300:
        raise ValueError('Incomplete equipment name join; check the source pages.')
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(verified, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    print(f"{len(verified['bases'])} base and {len(verified['uniques'])} unique names verified in Trade2")


if __name__ == '__main__':
    main()
