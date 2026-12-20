// Küçük CSV okuyucu/yazıcı (tırnaklı alanlar, virgül veya noktalı virgül ayırıcı).
export const csvOku = (metin) => {
  const satirlar = [];
  let alan = '', satir = [], tirnak = false;
  const ayirici = (metin.split('\n')[0].match(/;/g) || []).length > (metin.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < metin.length; i++) {
    const c = metin[i];
    if (tirnak) {
      if (c === '"' && metin[i + 1] === '"') { alan += '"'; i++; }
      else if (c === '"') tirnak = false;
      else alan += c;
    } else if (c === '"') tirnak = true;
    else if (c === ayirici) { satir.push(alan); alan = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && metin[i + 1] === '\n') i++;
      satir.push(alan); alan = '';
      if (satir.some((x) => x !== '')) satirlar.push(satir);
      satir = [];
    } else alan += c;
  }
  if (alan !== '' || satir.length) { satir.push(alan); if (satir.some((x) => x !== '')) satirlar.push(satir); }
  const [baslik, ...veri] = satirlar;
  const anahtar = baslik.map((b) => b.trim().replace(/^\uFEFF/, ''));
  return veri.map((s) => Object.fromEntries(anahtar.map((k, i) => [k, (s[i] ?? '').trim()])));
};

export const csvYaz = (satirlar, sutunlar) => {
  const kac = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [sutunlar.join(','), ...satirlar.map((r) => sutunlar.map((k) => kac(r[k])).join(','))].join('\n') + '\n';
};
