const FEEDS = {
  de: 'https://www.tagesschau.de/index~rss2.xml',
  region: 'https://news.google.com/rss/search?q=' + encodeURIComponent('Remscheid OR Wuppertal OR "Bergisches Land"') + '&hl=de&gl=DE&ceid=DE:de'
};

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '')
    .trim();
}
function tag(block, name) {
  const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(block);
  return m ? decode(m[1]) : '';
}
function parse(xml, fallbackSource, limit) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && out.length < limit) {
    const block = m[1];
    let title = tag(block, 'title');
    const link = tag(block, 'link');
    const src = tag(block, 'source') || fallbackSource;
    if (src && title.endsWith(' - ' + src)) title = title.slice(0, -(src.length + 3));
    const d = new Date(tag(block, 'pubDate'));
    if (!title || !/^https?:\/\//.test(link)) continue;
    out.push({ title, link, source: src, date: isNaN(d) ? null : d.toISOString() });
  }
  return out;
}
async function load(url, source, limit) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CleanPrimeApp/1.0)' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return parse(await r.text(), source, limit);
}

module.exports = async (req, res) => {
  const [de, region] = await Promise.allSettled([
    load(FEEDS.de, 'tagesschau.de', 6),
    load(FEEDS.region, '', 6)
  ]);
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(200).send(JSON.stringify({
    de: de.status === 'fulfilled' ? de.value : [],
    region: region.status === 'fulfilled' ? region.value : []
  }));
};
