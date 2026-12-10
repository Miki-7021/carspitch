/**
 * Scan des pépites — version autonome, sans base de données.
 *
 *   node scanner/scan.ts            (scan réel)
 *   DRY_RUN=1 node scanner/scan.ts  (aucun envoi, affichage seulement)
 *
 * Pour chaque modèle ciblé :
 *   1. lit les annonces AutoScout24 et 2ememain ;
 *   2. calcule une cote à partir de l'échantillon lui-même (régression
 *      prix ~ kilométrage + année, repli médiane) ;
 *   3. retient les annonces nettement sous la cote ;
 *   4. envoie une alerte Telegram et prévient la fonction `alert-match`,
 *      qui écrit aux personnes ayant demandé ce véhicule.
 *
 * Aucune dépendance externe : Node ≥ 22 suffit.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { buildSearchUrl, fetchSearchPage } from './lib/fetcher.ts';
import { parseSearchPage } from './lib/parser.ts';
import { buildTwoEmemainUrl, parseTwoEmemainSearchPage } from './lib/twoEmemain.ts';
import type { MarketCountry, RawAd } from './lib/types.ts';

// ─── Réglages ───────────────────────────────────────────────────────────────

const DRY_RUN = process.env['DRY_RUN'] === '1';
const ALERT_MATCH_URL = process.env['ALERT_MATCH_URL'] ?? '';
const WATCH_LIST_URL = process.env['WATCH_LIST_URL'] ?? '';
const WATCH_SECRET = process.env['WATCH_SECRET'] ?? '';
const PEPITE_URL = process.env['PEPITE_URL'] ?? '';
const PEPITE_SECRET = process.env['PEPITE_SECRET'] ?? '';
const MATCH_SECRET = process.env['MATCH_SECRET'] ?? '';

const SITE = 'https://carspitch.app';
const MIN_DISCOUNT = 0.18;      // 18 % sous la cote
// Plafond de sécurité : nombre d'annonces envoyées au matcher par passage.
const MAX_NOTIFY = 40;
const MAX_ALERTS = 2;           // par passage, tous modèles confondus
const MAX_PER_MODEL = 1;        // pour qu'un modèle ne prenne pas toute la place
const MIN_SAMPLES = 6;          // annonces nécessaires pour une cote
const SEEN_FILE = new URL('./seen.json', import.meta.url);

interface Target {
  brand: string;
  model: string;
  yearFrom: number;
  yearTo: number;
  maxPrice: number;
  /** Pays de la demande. Absent = tous les marchés. */
  country?: MarketCountry;
  /** Kilométrage maximum demandé, si renseigné. */
  maxKm?: number;
}

/** Modèles populaires en occasion : volume d'annonces suffisant pour coter. */
const DEFAULT_TARGETS: Target[] = [
  { brand: 'Toyota', model: 'Yaris', yearFrom: 2010, yearTo: 2019, maxPrice: 11000 },
  { brand: 'Honda', model: 'Jazz', yearFrom: 2009, yearTo: 2018, maxPrice: 10000 },
  { brand: 'Renault', model: 'Clio', yearFrom: 2012, yearTo: 2019, maxPrice: 10000 },
  { brand: 'Peugeot', model: '208', yearFrom: 2012, yearTo: 2019, maxPrice: 10000 },
  { brand: 'Volkswagen', model: 'Polo', yearFrom: 2010, yearTo: 2018, maxPrice: 11000 },
  { brand: 'Volkswagen', model: 'Golf', yearFrom: 2010, yearTo: 2018, maxPrice: 13000 },
  { brand: 'Mazda', model: 'Mazda3', yearFrom: 2010, yearTo: 2018, maxPrice: 12000 },
  { brand: 'Suzuki', model: 'Swift', yearFrom: 2011, yearTo: 2019, maxPrice: 9000 },
];

const MAX_TARGETS = 12;

/**
 * Modèles demandés par les personnes ayant confirmé une alerte.
 * Ils passent avant la liste par défaut : on cherche d'abord ce que les gens
 * attendent, pas ce qui était câblé dans le code.
 */
async function fetchWatchList(): Promise<Target[]> {
  if (!WATCH_LIST_URL) return [];

  try {
    const response = await fetch(WATCH_LIST_URL, {
      headers: WATCH_SECRET ? { 'x-watch-secret': WATCH_SECRET } : {},
    });
    if (!response.ok) {
      console.warn('watch-list', response.status);
      return [];
    }

    const data = await response.json();
    const items = Array.isArray(data?.items) ? data.items : [];

    return items
      .filter((item: Record<string, unknown>) => item.brand && item.model)
      .map((item: Record<string, unknown>) => ({
        brand: String(item.brand),
        model: String(item.model),
        yearFrom: item.year_from ? Number(item.year_from) : 2008,
        yearTo: item.year_to ? Number(item.year_to) : new Date().getFullYear(),
        maxPrice: item.max_price ? Number(item.max_price) : 25000,
        maxKm: item.max_km ? Number(item.max_km) : undefined,
        country: COUNTRIES.includes(String(item.country) as MarketCountry)
          ? (String(item.country) as MarketCountry)
          : undefined,
      }));
  } catch (error) {
    console.warn('watch-list injoignable :', (error as Error).message);
    return [];
  }
}

/** Fusionne les demandes et la liste par défaut, sans doublon. */
function mergeTargets(requested: readonly Target[]): Target[] {
  const seen = new Set<string>();
  const merged: Target[] = [];

  // « Mazda3 » et « Mazda 3 » désignent le même modèle : sans cette
  // normalisation, le scan passait deux fois sur le même modèle.
  // « Mazda3 » (catalogue) et « Mazda 3 » (saisie utilisateur) désignent le
  // même modèle : on retire la marque répétée en tête avant de comparer.
  const normalizeName = (value: string): string =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const targetKey = (target: Target): string => {
    const brand = normalizeName(target.brand);
    let model = normalizeName(target.model);
    if (model.startsWith(brand)) model = model.slice(brand.length);
    return `${brand}|${model}`;
  };

  for (const target of requested) {
    const key = `${targetKey(target)}|${target.country ?? 'eu'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(target);
    if (merged.length >= MAX_TARGETS) break;
  }

  // Un modèle déjà demandé ne doit pas être rescanné via la liste par défaut,
  // même avec un autre pays : la demande couvre déjà le cas.
  const requestedModels = new Set(
    requested.map((target) => targetKey(target)),
  );

  for (const target of DEFAULT_TARGETS) {
    if (merged.length >= MAX_TARGETS) break;
    if (requestedModels.has(targetKey(target))) continue;
    merged.push(target);
  }

  return merged;
}

const COUNTRIES: MarketCountry[] = ['BE', 'FR', 'NL', 'DE'];

// ─── Fiches carspitch ───────────────────────────────────────────────────────

interface Generation {
  slug: string;
  from: number;
  to: number;
}

const models: Record<string, Generation[]> = existsSync(new URL('./models.json', import.meta.url))
  ? JSON.parse(readFileSync(new URL('./models.json', import.meta.url), 'utf8'))
  : {};

/**
 * Fiche carspitch la plus proche de l'année de l'annonce.
 * On privilégie une génération qui contient l'année, puis la plus proche.
 */
/**
 * Ramène les libellés de carburant des places de marché à nos codes.
 * AutoScout24 renvoie « Benzin », « Benzin/Elektro », etc. selon le pays.
 */
function fuelCode(fuel: string | null): string {
  const text = String(fuel ?? '').toLowerCase();

  if (/elektr|electr|électr/.test(text)) return 'electrique';
  if (/hybrid|hybr/.test(text)) return 'hybride';
  if (/diesel|gasoil|gazole/.test(text)) return 'diesel';
  if (/benzin|essence|petrol|gasoline|benzina|gasolina|benzine/.test(text)) return 'essence';
  if (/lpg|gpl|autogas/.test(text)) return 'gpl';

  return '';
}

/**
 * Choix de la fiche correspondant à l'annonce.
 *
 * Sans année, l'ancienne version renvoyait la première génération du modèle
 * (la plus ancienne) : le lien menait sur une fiche qui ne correspondait pas à
 * la voiture annoncée. Désormais : l'année doit tomber dans la plage, ou s'en
 * écarter de deux ans au maximum ; sinon aucun lien n'est proposé.
 */
const slugFor = (brand: string, model: string, year: number | null, fuel: string | null): string | null => {
  // La base peut stocker « Mazda 3 » là où le catalogue écrit « Mazda3 ».
  const directKey = `${brand}|${model}`.toLowerCase();
  const prefixedKey = `${brand}|${brand}${model}`.toLowerCase();
  const list = models[directKey] ?? models[prefixedKey];
  if (!list || list.length === 0) return null;

  const wanted = fuelCode(fuel);

  if (!year) {
    // Une seule génération documentée pour ce carburant : le lien reste sûr.
    if (!wanted) return null;
    const matching = list.filter((generation) => generation.slug.endsWith(`-${wanted}`));
    return matching.length === 1 ? matching[0].slug : null;
  }

  let best: Generation | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const generation of list) {
    const inside = year >= generation.from && year <= generation.to;
    const distance = inside
      ? 0
      : Math.min(Math.abs(year - generation.from), Math.abs(year - generation.to));

    // Au-delà de deux ans d'écart, la génération n'est plus la bonne.
    if (!inside && distance > 2) continue;

    let score = (inside ? 1000 : 0) - distance * 10 + generation.to / 100;

    if (wanted && generation.slug.endsWith(`-${wanted}`)) score += 200;

    if (score > bestScore) {
      bestScore = score;
      best = generation;
    }
  }

  return best ? best.slug : null;
};

// ─── Mémoire des annonces déjà vues ─────────────────────────────────────────

type Seen = Record<string, string>;

function loadSeen(): Seen {
  try {
    return JSON.parse(readFileSync(SEEN_FILE, 'utf8')) as Seen;
  } catch {
    return {};
  }
}

function saveSeen(seen: Seen): void {
  const entries = Object.entries(seen).sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, 3000);
  writeFileSync(SEEN_FILE, JSON.stringify(Object.fromEntries(entries)), 'utf8');
}

// ─── Telegram ───────────────────────────────────────────────────────────────

/**
 * Envoi via la fonction Supabase « pepite ».
 *
 * GitHub Actions ne peut pas joindre api.telegram.org (connexion expirée) :
 * le runner appelle Supabase, qui relaie vers Telegram. Le jeton du bot ne
 * circule donc jamais dans le workflow.
 */
async function sendTelegram(text: string): Promise<boolean> {
  if (DRY_RUN) {
    console.log('\n--- message (simulation) ---\n' + text + '\n');
    return true;
  }
  if (!PEPITE_URL) {
    console.warn('PEPITE_URL absent : message non envoyé');
    return false;
  }

  try {
    const response = await fetch(PEPITE_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(PEPITE_SECRET ? { 'x-pepite-secret': PEPITE_SECRET } : {}),
      },
      body: JSON.stringify({ text }),
    });

    if (!response.ok) {
      console.error('pepite', response.status, await response.text());
      return false;
    }
    return true;
  } catch (error) {
    console.error('pepite', (error as Error).message);
    return false;
  }
}

async function notifyMatcher(
  ad: RawAd,
  target: Target,
  reference: { expected: number; samples: number },
  discount: number,
): Promise<void> {
  if (DRY_RUN || !ALERT_MATCH_URL) return;
  try {
    const matchResponse = await fetch(ALERT_MATCH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(MATCH_SECRET ? { 'x-match-secret': MATCH_SECRET } : {}),
      },
      body: JSON.stringify({
        title: ad.title,
        brand: target.brand,
        model: target.model,
        price: ad.price,
        year: ad.year,
        mileage: ad.mileage,
        country: ad.country,
        url: ad.url,
        source: ad.platform,
        external_id: ad.externalId,
        // Fiche de fiabilité correspondante, pour le lien dans l'alerte.
        slug: slugFor(target.brand, target.model, ad.year, ad.fuel),
        // Cote et décote : l'email peut expliquer pourquoi il est envoyé.
        expected: reference ? Math.round(reference.expected) : null,
        discount: reference && Number.isFinite(discount) ? Number(discount.toFixed(3)) : null,
        samples: reference ? reference.samples : null,
      }),
    });

    // Un refus du matcher était totalement silencieux : on le journalise.
    if (!matchResponse.ok) {
      console.error('alert-match', matchResponse.status, (await matchResponse.text()).slice(0, 200));
    }
  } catch (error) {
    console.error('alert-match', error);
  }
}

// ─── Collecte ───────────────────────────────────────────────────────────────

/** Deux pages : une seule ne fournit que 20 à 40 annonces, trop peu pour coter. */
async function collectAutoscout(target: Target): Promise<RawAd[]> {
  const ads: RawAd[] = [];

  for (const page of [1, 2]) {
    const url = buildSearchUrl({
      brand: target.brand,
      model: target.model,
      countries: target.country ? [target.country] : COUNTRIES,
      yearFrom: target.yearFrom,
      yearTo: target.yearTo,
      maxKm: 250000,
      page,
    });
    const fetched = await fetchSearchPage(url);
    ads.push(...parseSearchPage(fetched.html, { baseUrl: fetched.finalUrl }).ads);
    await new Promise((resolve) => setTimeout(resolve, 800));
  }

  return ads;
}

async function collectTwoEmemain(target: Target): Promise<RawAd[]> {
  try {
    const url = buildTwoEmemainUrl({ brand: target.brand, model: target.model });
    const page = await fetchSearchPage(url);
    return parseTwoEmemainSearchPage(page.html).ads;
  } catch (error) {
    console.warn('2ememain indisponible :', (error as Error).message);
    return [];
  }
}

// ─── Cote locale, par cohorte ───────────────────────────────────────────────

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

interface Reference {
  expected: number;
  samples: number;
}

/**
 * Valeur de référence pour une annonce précise.
 *
 * On compare ce qui est comparable : même millésime (± 1 an) et kilométrage
 * voisin (± 60 000 km). Une cote calculée sur toute la production d'un modèle
 * mélange une 2010 et une 2019, et fabrique des remises de 60 % qui n'existent
 * pas. Les 10 % extrêmes sont écartés de part et d'autre.
 */
function referenceFor(ad: RawAd, ads: readonly RawAd[]): Reference | null {
  if (!ad.year || !ad.mileage) return null;

  const sameYear = ads.filter(
    (other) => other !== ad && other.year && Math.abs(other.year - ad.year!) <= 1 && other.price > 0,
  );
  const closeKm = sameYear.filter(
    (other) => other.mileage && Math.abs(other.mileage - ad.mileage!) <= 60_000,
  );

  const cohort = closeKm.length >= 4 ? closeKm : sameYear;
  const needed = closeKm.length >= 4 ? 4 : 6;
  if (cohort.length < needed) return null;

  const prices = cohort.map((other) => other.price).sort((a, b) => a - b);
  const from = Math.floor(prices.length * 0.1);
  const to = Math.ceil(prices.length * 0.9);
  const trimmed = prices.slice(from, Math.max(from + 1, to));

  return { expected: median(trimmed), samples: cohort.length };
}

function formatEuro(value: number): string {
  return new Intl.NumberFormat('fr-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value);
}

function buildMessage(ad: RawAd, target: Target, expected: number, discount: number, slug: string | null, samples: number): string {
  const lines = [
    '🔥 <b>Pépite</b>',
    `${ad.title}`,
    '',
    `💶 ${formatEuro(ad.price)} · médiane ${formatEuro(expected)} (${samples} annonces) → <b>-${Math.round(discount * 100)} %</b>`,
    ad.year ? `📅 ${ad.year}${ad.mileage ? ` · ${new Intl.NumberFormat('fr-BE').format(ad.mileage)} km` : ''}` : '',
    `📍 ${ad.country} · ${ad.sellerType === 'dealer' ? 'professionnel' : 'particulier'}`,
    '',
    `🔗 ${ad.url}`,
  ];

  if (slug) lines.push(`📘 Fiche fiabilité : ${SITE}/fr/voiture/${slug}/`);

  return lines.filter(Boolean).join('\n');
}

// ─── Programme principal ────────────────────────────────────────────────────

async function main(): Promise<void> {
  const seen = loadSeen();
  const requested = await fetchWatchList();
  const targets = mergeTargets(requested);
  console.log(`veille : ${requested.length} demande(s) · ${targets.length} modèle(s) à scanner`);
  if (requested.length > 0) console.log('  demandes : ' + requested.map((t) => `${t.brand} ${t.model} (${t.country ?? 'eu'}, ${t.yearFrom}-${t.yearTo}, ≤${t.maxPrice} €${t.maxKm ? ', ≤' + t.maxKm + ' km' : ''})`).join(' · '));
  const startedAt = new Date();
  let alerts = 0;
  let scanned = 0;
  let notified = 0;

  for (const target of targets) {
    // On continue à collecter même quand le plafond d'envoi est atteint :
    // la limite porte sur les alertes, pas sur la veille.
    let ads: RawAd[] = [];
    try {
      ads = await collectAutoscout(target);
    } catch (error) {
      console.warn(`${target.brand} ${target.model} — AutoScout24 : ${(error as Error).message}`);
    }

    // 2ememain complète l'échantillon belge.
    const belgian = await collectTwoEmemain(target);
    ads = [...ads, ...belgian].filter((ad) => ad.price > 0 && ad.year && ad.mileage);

    scanned += ads.length;
    if (ads.length < MIN_SAMPLES) {
      console.log(`${target.brand} ${target.model} : ${ads.length} annonces, échantillon trop faible`);
      continue;
    }

    let found = 0;
    let compared = 0;

    for (const ad of ads) {
      if (ad.price < 1500 || ad.price > target.maxPrice) continue;
      if (seen[`${ad.platform}:${ad.externalId}`]) continue;

      const reference = referenceFor(ad, ads);
      if (!reference) continue;
      compared += 1;

      const discount = (reference.expected - ad.price) / reference.expected;
      // Au-delà de 55 %, c'est presque toujours une annonce incomplète,
      // un véhicule accidenté ou une erreur de saisie : on ne l'annonce pas.
      if (discount < MIN_DISCOUNT || discount > 0.55) continue;

      // Les alertes personnelles ne dépendent pas du plafond du canal public :
      // le matcher reçoit chaque pépite, même quand Telegram est déjà saturé.
      // Sans cela, les demandes arrivées en fin de liste ne recevaient jamais rien.
      if (notified < MAX_NOTIFY) {
        notified += 1;
        await notifyMatcher(ad, target, reference, discount);
      }

      // Plafond d'envoi du canal public.
      if (alerts >= MAX_ALERTS || found >= MAX_PER_MODEL) continue;

      seen[`${ad.platform}:${ad.externalId}`] = startedAt.toISOString();
      const slug = slugFor(target.brand, target.model, ad.year, ad.fuel);
      const sent = await sendTelegram(
        buildMessage(ad, target, reference.expected, discount, slug, reference.samples),
      );
      if (sent) {
        alerts += 1;
        found += 1;
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }

    console.log(
      `${target.brand} ${target.model} : ${ads.length} annonces · ${compared} comparables · ${found} pépite(s)`,
    );
  }

  saveSeen(seen);
  console.log(`\nterminé : ${scanned} annonces lues, ${alerts} alerte(s)${DRY_RUN ? ' (simulation)' : ''}`);
}

try {
  await main();
} catch (error) {
  // Un échec réseau ne doit pas faire échouer le workflow entier.
  console.error('scan interrompu :', error);
  process.exitCode = 0;
}
