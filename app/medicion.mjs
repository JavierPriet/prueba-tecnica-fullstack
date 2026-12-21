const c = await (await fetch('http://localhost:3000/api/casos?corte=2026-11-18')).json();
const sev = {};
for (const x of c.casos) sev[x.severidad] = (sev[x.severidad] || 0) + 1;
console.log('casos: ' + c.casos.length + ' ' + JSON.stringify(sev));
const k = await (await fetch('http://localhost:3000/api/cartera?corte=2026-11-18')).json();
console.log('resumen: ' + JSON.stringify(k.resumen));