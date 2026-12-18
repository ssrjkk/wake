const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas');
const graph = document.createElement('div');
graph.className = 'graph';
canvas.replaceWith(graph);
graph.append(canvas);
const ctx = canvas.getContext('2d');
const fmt = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const text = (id, value) => ($(id).textContent = value);
const color = (n) => (n >= 0 ? 'up' : 'down');
const cashStart = 10000;
const candles = new Map();
let markets,
  market,
  period = 3,
  side = 1,
  balance = cashStart,
  trades = [];
const last = (a) => a[a.length - 1];
const series = (m) => candles.get(m.symbol);
const price = (m) => last(series(m)).c;
const free = () => balance - trades.reduce((n, t) => n + (t.closed ? 0 : t.size), 0);
const pnl = (t) => t.side * t.size * ((t.exit ?? price(t.asset)) / t.entry - 1);
const displayedPnl = (t) => {
  const value = pnl(t);
  return Math.abs(value) < 0.005 ? 0 : value;
};
const node = (tag, str, cls = '') => {
  const el = document.createElement(tag);
  el.textContent = str;
  el.className = cls;
  return el;
};

// One simulated five-minute bar per tick. Larger intervals use the same trades.
function append(m, delta) {
  const bars = series(m),
    o = last(bars)?.c ?? m.price;
  const c = o * (1 + delta);
  bars.push({
    o,
    c,
    h: Math.max(o, c) * (1 + Math.random() * 0.001),
    l: Math.min(o, c) * (1 - Math.random() * 0.001),
    v: Math.random() + 0.1,
  });
  if (bars.length > 4800) bars.shift();
}
function draw(pointer) {
  const w = graph.clientWidth,
    h = graph.clientHeight,
    scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  ctx.scale(scale, scale);
  const cols = w < 500 ? 40 : 72;
  const raw = series(market).slice(-cols * period);
  const bars = [];
  for (let i = 0; i < raw.length; i += period) {
    const group = raw.slice(i, i + period);
    bars.push({
      o: group[0].o,
      c: last(group).c,
      h: Math.max(...group.map((b) => b.h)),
      l: Math.min(...group.map((b) => b.l)),
      v: group.reduce((a, b) => a + b.v, 0),
    });
  }
  const hi = Math.max(...bars.map((b) => b.h)),
    lo = Math.min(...bars.map((b) => b.l));
  const right = w - 80,
    step = right / cols,
    y = (n) => 12 + ((hi - n) / (hi - lo)) * (h * 0.76 - 20);
  ctx.font = '12px Inter, sans-serif';
  for (let i = 0; i <= 5; i++) {
    const n = lo + ((hi - lo) * i) / 5;
    ctx.fillStyle = '#29292c';
    ctx.fillRect(0, y(n), right, 1);
    ctx.fillStyle = '#a3a3af';
    ctx.fillText(fmt(n), right + 6, y(n) + 4);
  }
  const vMax = Math.max(...bars.map((b) => b.v));
  bars.forEach((b, i) => {
    const x = step * (i + 0.5);
    ctx.fillStyle = b.c >= b.o ? '#48d9a1' : '#ff667c';
    ctx.fillRect(x, y(b.h), 1, y(b.l) - y(b.h));
    ctx.fillRect(x - step * 0.31, y(Math.max(b.o, b.c)), step * 0.66, Math.max(1, Math.abs(y(b.o) - y(b.c))));
    ctx.globalAlpha = 0.38;
    ctx.fillRect(x - step * 0.31, h - 19, step * 0.66, (-h * 0.16 * b.v) / vMax);
    ctx.globalAlpha = 1;
  });
  ctx.fillStyle = '#a3a3af';
  for (let i = 0; i < 4; i++) {
    const min = ((4 - i) * cols * period * 5) / 4;
    ctx.fillText('−' + (min >= 60 ? +(min / 60).toFixed(1) + 'ч' : min + 'м'), (right * i) / 4, h - 2);
  }
  const idx = pointer === undefined ? cols - 1 : Math.max(0, Math.min(cols - 1, Math.floor(pointer / step)));
  if (pointer !== undefined) {
    ctx.fillStyle = '#ffffff66';
    ctx.fillRect((idx + 0.5) * step, 0, 1, h - 19);
  }
  const bar = bars[idx];
  text('ohlc', ['o', 'h', 'l', 'c'].map((key) => key.toUpperCase() + ' ' + fmt(bar[key])).join('   '));
}
function amounts() {
  text('cash', fmt(free()) + ' USD');
  text('qty', ((+$('amount').value || 0) / price(market)).toFixed(5) + ' ' + market.symbol);
  text('open', (side === 1 ? 'Открыть лонг · ' : 'Открыть шорт · ') + market.symbol);
  $('open').className = color(side);
}
function journal() {
  $('positions').replaceChildren();
  if (!trades.length) text('positions', 'Выберите рынок и откройте учебную позицию.');
  for (const t of trades) {
    const row = node('div', '', 'position');
    const label = node('div', t.side === 1 ? 'Лонг' : 'Шорт');
    label.prepend(node('b', t.asset.symbol + ' / USD'));
    const result = node('span', '', 'result');
    row.append(label, node('span', fmt(t.size) + ' USD'), node('span', 'Вход ' + fmt(t.entry)), result);
    if (t.closed) row.append(node('span', 'Выход ' + fmt(t.exit)));
    else {
      const btn = node('button', 'Закрыть');
      btn.onclick = () => {
        t.closed = true;
        t.exit = price(t.asset);
        balance += pnl(t);
        text('message', 'Позиция закрыта. Результат ' + fmt(displayedPnl(t)) + ' USD');
        journal();
      };
      row.append(btn);
    }
    $('positions').append(row);
  }
  updateResults();
}
function updateResults() {
  document.querySelectorAll('.result').forEach((el, i) => {
    const value = displayedPnl(trades[i]);
    el.className = 'result ' + color(value);
    el.textContent = (value >= 0 ? '+' : '') + fmt(value) + ' USD';
  });
  amounts();
}
function refresh() {
  const p = price(market),
    day = series(market).slice(-288);
  const change = 100 * (p / day[0].o - 1);
  text('price', fmt(p));
  text('mid', fmt(p));
  text('change', (change >= 0 ? '+' : '') + change.toFixed(2) + '%');
  $('change').className = color(change);
  text('high', fmt(Math.max(...day.map((b) => b.h))));
  text('low', fmt(Math.min(...day.map((b) => b.l))));
  text('volume', market.volume + ' млн');
  text('unit', 'Объём, ' + market.symbol);
  for (const key of ['asks', 'bids']) {
    $(key).replaceChildren();
    for (let i = 1; i <= 7; i++) {
      const row = node('div', '', 'row');
      row.append(
        node('span', fmt(p + Math.max(0.01, p * 0.00012) * (key === 'asks' ? 8 - i : -i))),
        node('span', ((100 + Math.random() * 5000) / p).toFixed(4)),
      );
      $(key).append(row);
    }
  }
  draw();
  updateResults();
}
async function boot() {
  const response = await fetch('./markets.json');
  if (!response.ok) throw Error();
  const data = await response.json();
  if (data.mode !== 'demo' || !data.markets?.length) throw Error();
  markets = data.markets;
  for (const m of markets) {
    $('market').add(new Option(m.symbol, m.symbol));
    candles.set(m.symbol, []);
    for (let i = 0; i < 4800; i++) append(m, (Math.random() - 0.5) * 0.003 + m.change / 100 / 288);
    const factor = m.price / price(m);
    for (const bar of series(m)) for (const key of ['o', 'h', 'l', 'c']) bar[key] *= factor;
  }
  market = markets[0];
  $('market').onchange = () => {
    market = markets.find((m) => m.symbol === $('market').value);
    text('message', '');
    refresh();
  };
  for (const btn of $('periods').children)
    btn.onclick = () => {
      period = +btn.dataset.period;
      for (const b of $('periods').children) b.setAttribute('aria-pressed', String(b === btn));
      draw();
    };
  for (const btn of $('sizes').children)
    btn.onclick = () => {
      $('amount').value = (Math.floor(Math.max(0, free()) * parseInt(btn.textContent) + 1e-7) / 100).toFixed(
        2,
      );
      amounts();
    };
  for (const key of ['long', 'short'])
    $(key).onclick = () => {
      side = key === 'long' ? 1 : -1;
      $('long').setAttribute('aria-pressed', String(side === 1));
      $('short').setAttribute('aria-pressed', String(side === -1));
      amounts();
    };
  $('amount').oninput = amounts;
  $('open').onclick = () => {
    const size = $('amount').valueAsNumber;
    if (!Number.isFinite(size) || !$('amount').validity.valid || size > free() + 1e-8)
      return text('message', 'Введите сумму от 1 USD в пределах доступного баланса.');
    trades.unshift({ size, side, asset: market, entry: price(market) });
    text('message', 'Учебная позиция открыта. Результат — в разделе «Мои сделки».');
    journal();
  };
  $('reset').onclick = () => {
    balance = cashStart;
    trades = [];
    text('message', 'Демосчёт восстановлен.');
    journal();
  };
  text(
    'notice',
    'Симуляция · 5 минут рынка за 3 секунды. Данные и сделки учебные. При обновлении страницы счёт сбросится.',
  );
  $('terminal').hidden = false;
  $('periods').children[1].click();
  journal();
  refresh();
  new ResizeObserver(() => draw()).observe(graph);
  canvas.onpointermove = (e) => draw(e.offsetX);
  canvas.onpointerleave = () => draw();
  setInterval(() => {
    for (const m of markets) append(m, (Math.random() - 0.5) * 0.003);
    refresh();
  }, 3000);
}
boot().catch(() => text('notice', 'Не удалось открыть учебный рынок. Обновите страницу.'));
