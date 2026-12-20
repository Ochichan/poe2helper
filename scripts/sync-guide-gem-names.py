"""Join PoE2DB's localized gem links, then verify both spellings in official Trade2."""
import json
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
TRADE = ['/api/trade2/data/items']
PAGES = ['Skill_Gems', 'Support_Gems']


class GemLinks(HTMLParser):
    def __init__(self, lang):
        super().__init__()
        self.lang = '/' + lang + '/'
        self.slug = None
        self.names = {}

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            attrs = dict(attrs)
            href = attrs.get('href', '')
            self.slug = href[len(self.lang):] if href.startswith(self.lang) and 'gem_' in attrs.get('class', '') else None

    def handle_endtag(self, tag):
        if tag == 'a':
            self.slug = None

    def handle_data(self, data):
        if self.slug and data.strip():
            self.names.setdefault(self.slug, set()).add(data.strip())


def fetch(url):
    req = Request(url, headers={'User-Agent': 'WraeclastLedger public gem dictionary sync'})
    with urlopen(req, timeout=30) as resp:
        return resp.read().decode('utf-8')


def main():
    urls = ['https://' + host + TRADE[0] for host in ['www.pathofexile.com', 'poe.kakaogames.com']]
    urls += [f'https://poe2db.tw/{lang}/{page}' for lang in ['us', 'kr'] for page in PAGES]
    with ThreadPoolExecutor(max_workers=3) as pool:
        en, ko, *pages = pool.map(fetch, urls)
    def trade_gems(payload):
        return {row['type'] for group in json.loads(payload)['result'] if group['id'] == 'gem' for row in group['entries']}
    official_en, official_ko = trade_gems(en), trade_gems(ko)
    pairs = {}
    for index in range(len(PAGES)):
        en_links, ko_links = GemLinks('us'), GemLinks('kr')
        en_links.feed(pages[index])
        ko_links.feed(pages[index + len(PAGES)])
        for slug, names in en_links.names.items():
            en_hits = names & official_en
            ko_hits = ko_links.names.get(slug, set()) & official_ko
            if len(en_hits) == len(ko_hits) == 1:
                pairs.setdefault(en_hits.pop(), set()).update(ko_hits)
    verified = {en: next(iter(names)) for en, names in sorted(pairs.items()) if len(names) == 1}
    if len(verified) < 500:
        raise ValueError(f'Only {len(verified)} verified gem names. Inspect the upstream format.')
    out = ROOT / 'src/data/guideGemNames.json'
    out.write_text(json.dumps(verified, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{len(verified)} verified EN/KO gem pairs')


if __name__ == '__main__':
    main()
