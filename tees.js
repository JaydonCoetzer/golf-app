/* Published tee boxes (metres, course rating, slope) for Cape Town–area courses.
   Sources: satop100courses.com, Hole19, TheGrint, GolfPass. Per-hole lengths are scaled
   from the mapped course to each tee's total. g: 'M' men, 'W' women. */
const TEE_DB = [
  [/royal cape/i, [['Yellow','M',6065,72.3,127],['White','M',5709,70.5,127],['Red','M',5236,67.9,117],['White','W',5709,76.8,137],['Red','W',5236,73.7,131]]],
  [/(king david|^mowbray)/i, [['Yellow','M',5916,71.7,124],['White','M',5570,70.0,121],['Red','M',5051,67.3,116],['White','W',5570,76.6,131],['Red','W',5051,73.1,124]]],
  [/parow/i, [['White','M',5995,71.8,126]]],
  [/bellville/i, [['White','M',5814,71.6,132],['Blue','M',5401,69.2,124],['Red','M',4866,66.3,115],['Blue','W',5401,75.5,127],['Red','W',4866,71.5,120]]],
  [/milnerton/i, [['Yellow','M',5975,72.4,122],['White','M',5623,70.4,116],['Red','M',5111,67.6,112]]],
  [/durbanville/i, [['White','M',5957,71.7,128],['Blue','M',5541,69.4,124],['Red','M',5042,66.7,112]]],
  [/clovelly/i, [['Yellow','M',5794,71.0,125],['White','M',5469,69.3,123],['Red','M',5087,67.1,116],['White','W',5469,74.9,133],['Red','W',5087,72.4,126]]],
  [/westlake/i, [['Yellow','M',5867,71.2,123],['White','M',5558,69.5,120],['Red','M',5100,66.9,114],['White','W',5558,75.6,130],['Red','W',5100,72.6,124]]],
  [/steenberg/i, [['Yellow','M',6106,72.8,127],['White','M',5795,71.0,125],['Blue','M',5429,69.1,122],['Grey','M',5235,68.1,118],['Red','M',5113,67.4,114],['Green','M',4799,65.9,112],
    ['White','W',5795,77.7,136],['Blue','W',5429,74.9,129],['Grey','W',5235,73.5,126],['Red','W',5113,72.9,124],['Green','W',4799,71.2,120]]],
  [/metropolitan/i, [['Blue','M',5860,70.4,127],['White','M',5651,68.0,123]]],
  [/atlantic beach/i, [['Yellow','M',6203,72.8,127],['White','M',5866,71.0,123],['Blue','M',5392,68.8,114],['Red','M',4945,66.5,109]]],
  [/kuils/i, [['Yellow','M',5767,70.5,118],['Blue','M',5363,68.4,114],['Red','M',4784,64.7,112],['Blue','W',5363,74.6,123]]],
  [/erinvale/i, [['Yellow','M',6440,74.6,137],['White','M',6052,72.2,135],['Blue','M',5643,69.8,129],['Red','M',5110,67.4,120],['Blue','W',5643,76.6,140],['Red','W',5110,72.8,131]]],
  [/zalze/i, [['Yellow','M',6326,73.7,138],['White','M',5939,71.4,137],['Blue','M',5431,68.8,126],['Red','M',4991,66.7,115],['Green','M',4479,64.3,104]]],
  [/^stellenbosch/i, [['Yellow','M',6388,73.4,129],['Red','M',5082,66.5,112]]],
  [/^strand golf/i, [['Yellow','M',5997,72.0,123],['White','M',5605,70.0,120],['Red','M',4977,67.2,110],['White','W',5605,75.8,135],['Red','W',4977,72.9,128]]],
  [/somerset west/i, [['White','M',5665,70.6,128],['Red','M',4787,66.0,111]]],
  [/^paarl/i, [['Yellow','M',6214,72.7,134],['White','M',5978,71.5,134],['Blue','M',5598,69.7,127],['Red','M',5080,67.1,115]]],
  [/langebaan country/i, [['Yellow','M',6269,73.1,123],['White','M',6071,null,null],['Red','W',5202,null,null]]],
  [/malmesbury/i, [['White','M',5990,71.5,122]]],
  [/pearl valley/i, [['Black','M',6577,75.5,134],['Yellow','M',6162,73.5,138],['White','M',5716,70.6,129],['Green','M',5358,68.9,126],['Red','M',4655,65.0,110]]],
];

/* Build tee sets for a course from TEE_DB, scaling per-hole lengths to each tee's total. */
function knownTees(name, d) {
  const row = TEE_DB.find(([re]) => re.test(name || '')); if (!row) return null;
  const n = d.pars.length >= 18 ? 18 : (d.count || d.pars.length), pars = d.pars.slice(0, n);
  const base = d.len && d.len.slice(0, n).every(Boolean) ? d.len.slice(0, n) : pars.map(p => p === 3 ? 150 : p === 5 ? 470 : 340);
  const tot = base.reduce((a, b) => a + b, 0);
  return row[1].map(([nm, g, m, cr, slope]) => ({ name: nm, g, cr, slope, pars: pars.slice(), si: d.si ? d.si.slice(0, n) : null,
    len: base.map(l => Math.round(l * m / tot)) }));
}
