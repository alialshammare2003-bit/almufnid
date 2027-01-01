// يولّد صفحات الشبهات + خريطة الموقع قبل بناء Vite
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'public', 'shubuha');
const { site, items } = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'shubuhat.json'), 'utf8'));

const e = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `body{margin:0;background:#0f1a17;color:#eae7df;font-family:Tahoma,Arial,sans-serif;line-height:1.9}
.w{max-width:820px;margin:0 auto;padding:0 18px}header{border-bottom:2px solid #c9a227;background:#142a24;padding:14px 0}
header a{color:#c9a227;font-size:20px;font-weight:700;text-decoration:none}a{color:#f0d070}
main{padding:22px 0}h1{color:#c9a227;font-size:25px;line-height:1.6}h2{color:#c9a227;font-size:18px;margin-top:26px}
.q{background:#142a24;border-right:4px solid #c9a227;border-radius:10px;padding:12px 14px}
.c{background:#142a24;border:1px solid #22453a;border-radius:10px;padding:12px 14px;margin:8px 0}
.c b{color:#c9a227}.c a{display:block;font-size:14px}
.cta{display:inline-block;margin:20px 0;background:#c9a227;color:#10231d;padding:11px 20px;border-radius:9px;font-weight:700;text-decoration:none}
details{background:#142a24;border:1px solid #22453a;border-radius:9px;padding:8px 12px;margin:7px 0}
summary{color:#f0d070;font-weight:700;cursor:pointer}
footer{border-top:1px solid #22453a;margin-top:30px;padding:16px 0;color:#a9bdb4;font-size:13px}`;

function html({ title, desc, url, body, json }) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)}</title>
<meta name="description" content="${e(desc)}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article"><meta property="og:locale" content="ar_AR">
<meta property="og:site_name" content="${e(site.name)}"><meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(desc)}"><meta property="og:url" content="${url}">
<meta property="og:image" content="${site.baseUrl}/assets/aistudio/image_8b66ed52.png">
<meta property="og:image:width" content="1920"><meta property="og:image:height" content="1080">
<meta property="og:image:alt" content="${e(site.name)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${e(title)}">
<meta name="twitter:description" content="${e(desc)}"><meta name="twitter:image" content="${site.baseUrl}/assets/aistudio/image_8b66ed52.png">
<style>${CSS}</style><script type="application/ld+json">${JSON.stringify(json)}</script></head><body>
<header><div class="w"><a href="/">${e(site.name)}</a></div></header>
<main class="w">${body}</main>
<footer><div class="w"><p>${e(site.name)} — ${e(site.tagline)}</p>
<p><a href="/">التطبيق</a> · <a href="/shubuha/">كل الشبهات</a> · <a href="/sitemap.xml">خريطة الموقع</a></p>
<p>المصادر للتحقق: shamela.ws · ar.lib.eshia.ir · ablibrary.net</p></div></footer></body></html>`;
}

const srcs = (t, list) => !list || !list.length ? '' :
  `<div class="c"><b>${e(t)}</b>${list.map(s => `<a href="${e(s.url)}" target="_blank" rel="noopener">${e(s.label)}</a>`).join('')}</div>`;

function page(it) {
  const url = `${site.baseUrl}/shubuha/${it.slug}/`;
  const secs = it.sections.map(s =>
    `<h2>${e(s.h2)}</h2>${(s.paras || []).map(p => `<p>${e(p)}</p>`).join('')}` +
    (s.bullets ? `<ul>${s.bullets.map(b => `<li>${e(b)}</li>`).join('')}</ul>` : '')).join('');
  const faq = (it.faq || []).map(f => `<details><summary>${e(f.q)}</summary><p>${e(f.a)}</p></details>`).join('');
  const rel = (it.related || []).map(s => items.find(x => x.slug === s)).filter(Boolean)
    .map(r => `<div class="c"><a href="/shubuha/${r.slug}/">${e(r.h1)}</a></div>`).join('');
  const body = `<p style="font-size:13px"><a href="/">الرئيسية</a> ← <a href="/shubuha/">الشبهات</a></p>
<h1>${e(it.h1)}</h1><div class="q"><b style="color:#c9a227">الشبهة كما تُطرح:</b><br>${e(it.question)}</div>
${secs}<h2>المصادر للتحقق</h2>${srcs('من مصادر الشيعة', it.shiaSources)}${srcs('الإلزام من كتب المخالفين', it.sunniSources)}
<a class="cta" href="/">ولّد التفنيد الكامل بالاقتباسات من التطبيق ←</a>
${faq ? `<h2>أسئلة متكررة</h2>${faq}` : ''}${rel ? `<h2>شبهات ذات صلة</h2>${rel}` : ''}
<p style="color:#a9bdb4;font-size:13px">آخر تحديث: ${e(it.updated || '')}</p>`;
  const json = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'Article', headline: it.h1, description: it.description, inLanguage: 'ar', datePublished: it.updated, dateModified: it.updated, mainEntityOfPage: { '@type': 'WebPage', '@id': url }, publisher: { '@type': 'Organization', name: site.name } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: `${site.baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'الشبهات', item: `${site.baseUrl}/shubuha/` },
        { '@type': 'ListItem', position: 3, name: it.h1, item: url }] },
      ...((it.faq || []).length ? [{ '@type': 'FAQPage', mainEntity: it.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : [])
    ]
  };
  return html({ title: it.title, desc: it.description, url, body, json });
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const it of items) {
  fs.mkdirSync(path.join(OUT, it.slug), { recursive: true });
  fs.writeFileSync(path.join(OUT, it.slug, 'index.html'), page(it));
}

const idxUrl = `${site.baseUrl}/shubuha/`;
const idxBody = `<p style="font-size:13px"><a href="/">الرئيسية</a> ← الشبهات</p><h1>فهرس الشبهات</h1>
<p>كل شبهة في صفحة مستقلة: نصّها، تحريرها العقلي، مواضع الشواهد، ومواضع الإلزام.</p>
${items.map(it => `<div class="c"><h2 style="margin:0;font-size:18px"><a href="/shubuha/${it.slug}/">${e(it.h1)}</a></h2><p style="margin:6px 0 0;font-size:14px;color:#a9bdb4">${e(it.description)}</p></div>`).join('')}
<a class="cta" href="/">افتح تطبيق التفنيد ←</a>`;
const idxJson = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'فهرس الشبهات', inLanguage: 'ar', url: idxUrl, hasPart: items.map(it => ({ '@type': 'Article', headline: it.h1, url: `${site.baseUrl}/shubuha/${it.slug}/` })) };
fs.writeFileSync(path.join(OUT, 'index.html'), html({ title: `فهرس الشبهات — ${site.name}`, desc: 'قائمة الشبهات المطروحة على المذهب الشيعي، كل واحدة في صفحة مستقلة مع تحريرها ومواضع الشواهد والإلزام من المصادر المعتمدة.', url: idxUrl, body: idxBody, json: idxJson }));

const today = new Date().toISOString().slice(0, 10);
const urls = [['', '1.0', 'weekly', today], ['shubuha/', '0.9', 'weekly', today],
  ...items.map(it => [`shubuha/${it.slug}/`, '0.8', 'monthly', it.updated || today])];
fs.writeFileSync(path.join(ROOT, 'public', 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(([p, pr, cf, lm]) => `<url><loc>${site.baseUrl}/${p}</loc><lastmod>${lm}</lastmod><changefreq>${cf}</changefreq><priority>${pr}</priority></url>`).join('')}</urlset>`);

console.log(`[shubuhat] تم توليد ${items.length} صفحة + الفهرس + sitemap.xml`);
