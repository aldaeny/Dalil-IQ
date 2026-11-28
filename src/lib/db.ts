import fs from 'node:fs';
import path from 'node:path';
import { createClient, type LibsqlClient } from '@libsql/client';
import { SEED_FUEL_REPORTS, SEED_PLACES, SEED_REVIEWS } from './seed-data';
import type {
  CategorySlug,
  CitySlug,
  FuelReport,
  FuelType,
  Place,
  PlaceMetadata,
  QueueStatus,
  Review,
  SortOption,
} from './types';
import { haversineDistanceKm, isPlaceOpenNow } from './utils';

// Database client singleton
declare global {
  var __dalilDb: LibsqlClient | undefined;
  var __dalilDbInitialized: boolean | undefined;
}

// Check if we're in production (Vercel) with Turso credentials
const TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL;
const TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN;
const USE_TURSO = !!TURSO_DATABASE_URL && !!TURSO_AUTH_TOKEN;

function getDb(): LibsqlClient {
  if (!globalThis.__dalilDb) {
    if (USE_TURSO) {
      // Production: Use Turso (libSQL HTTP) - works on Vercel Serverless
      globalThis.__dalilDb = createClient({
        url: TURSO_DATABASE_URL!,
        authToken: TURSO_AUTH_TOKEN!,
      });
    } else {
      // Local development: Use file-based SQLite
      const DATA_DIR = path.join(process.cwd(), 'data');
      const DB_PATH = path.join(DATA_DIR, 'dalil.db');
      fs.mkdirSync(DATA_DIR, { recursive: true });
      globalThis.__dalilDb = createClient({
        url: `file:${DB_PATH}`,
      });
    }
  }

  if (!globalThis.__dalilDbInitialized) {
    initializeAndSeed(globalThis.__dalilDb);
    globalThis.__dalilDbInitialized = true;
  }

  return globalThis.__dalilDb;
}

async function initializeAndSeed(db: LibsqlClient): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS places (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      city TEXT NOT NULL,
      district_ar TEXT NOT NULL,
      district_en TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      description_ar TEXT NOT NULL,
      description_en TEXT NOT NULL,
      address_ar TEXT NOT NULL,
      address_en TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      price_level INTEGER NOT NULL DEFAULT 2,
      is_24_hours INTEGER NOT NULL DEFAULT 0,
      open_time TEXT NOT NULL DEFAULT '09:00',
      close_time TEXT NOT NULL DEFAULT '23:00',
      image_url TEXT NOT NULL,
      amenities_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      verified INTEGER NOT NULL DEFAULT 1,
      featured INTEGER NOT NULL DEFAULT 0,
      rating_avg REAL NOT NULL DEFAULT 0,
      review_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_places_category ON places(category);
    CREATE INDEX IF NOT EXISTS idx_places_city ON places(city);
    CREATE INDEX IF NOT EXISTS idx_places_featured ON places(featured);

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL,
      comment TEXT NOT NULL,
      visit_type TEXT NOT NULL DEFAULT 'family',
      created_at TEXT NOT NULL,
      FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_reviews_place_id ON reviews(place_id);

    CREATE TABLE IF NOT EXISTS favorites (
      visitor_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (visitor_id, place_id),
      FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS fuel_reports (
      id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      queue_status TEXT NOT NULL,
      fuel_available_json TEXT NOT NULL DEFAULT '[]',
      note TEXT NOT NULL DEFAULT '',
      reporter_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_fuel_reports_place_id ON fuel_reports(place_id);
  `);

  const countResult = await db.execute('SELECT COUNT(*) as cnt FROM places');
  const countRow = countResult.rows[0] as { cnt: number } | undefined;
  if (!countRow || countRow.cnt === 0) {
    await db.execute('BEGIN TRANSACTION');
    try {
      for (let i = 0; i < SEED_PLACES.length; i++) {
        const p = SEED_PLACES[i];
        const reviewsForPlace = SEED_REVIEWS.filter((r) => r.placeId === p.id);
        const reviewCount = reviewsForPlace.length;
        const ratingAvg =
          reviewCount > 0
            ? Math.round((reviewsForPlace.reduce((s, r) => s + r.rating, 0) / reviewCount) * 10) / 10
            : 0;

        await db.execute({
          sql: `
            INSERT INTO places (
              id, slug, category, city, district_ar, district_en,
              name_ar, name_en, description_ar, description_en,
              address_ar, address_en, lat, lng, phone, price_level,
              is_24_hours, open_time, close_time, image_url,
              amenities_json, metadata_json, verified, featured,
              rating_avg, review_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          args: [
            p.id,
            p.slug,
            p.category,
            p.city,
            p.districtAr,
            p.districtEn,
            p.nameAr,
            p.nameEn,
            p.descriptionAr,
            p.descriptionEn,
            p.addressAr,
            p.addressEn,
            p.lat,
            p.lng,
            p.phone,
            p.priceLevel,
            p.is24Hours ? 1 : 0,
            p.openTime,
            p.closeTime,
            p.imageUrl,
            JSON.stringify(p.amenities),
            JSON.stringify(p.metadata),
            p.verified ? 1 : 0,
            p.featured ? 1 : 0,
            ratingAvg,
            reviewCount,
            new Date(Date.now() - i * 3600_000).toISOString(),
          ],
        });
      }

      for (let i = 0; i < SEED_REVIEWS.length; i++) {
        const r = SEED_REVIEWS[i];
        await db.execute({
          sql: `INSERT INTO reviews (id, place_id, author_name, rating, comment, visit_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [
            r.id,
            r.placeId,
            r.authorName,
            r.rating,
            r.comment,
            r.visitType,
            new Date(Date.now() - (i + 1) * 7200_000).toISOString(),
          ],
        });
      }

      for (let i = 0; i < SEED_FUEL_REPORTS.length; i++) {
        const f = SEED_FUEL_REPORTS[i];
        await db.execute({
          sql: `INSERT INTO fuel_reports (id, place_id, queue_status, fuel_available_json, note, reporter_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [
            f.id,
            f.placeId,
            f.queueStatus,
            JSON.stringify(f.fuelAvailable),
            f.note,
            f.reporterName,
            new Date(Date.now() - (i + 1) * 900_000).toISOString(),
          ],
        });
      }

      await db.execute('COMMIT');
    } catch (err) {
      await db.execute('ROLLBACK');
      throw err;
    }
  }
}

interface PlaceRow {
  id: string;
  slug: string;
  category: string;
  city: string;
  district_ar: string;
  district_en: string;
  name_ar: string;
  name_en: string;
  description_ar: string;
  description_en: string;
  address_ar: string;
  address_en: string;
  lat: number;
  lng: number;
  phone: string;
  price_level: number;
  is_24_hours: number;
  open_time: string;
  close_time: string;
  image_url: string;
  amenities_json: string;
  metadata_json: string;
  verified: number;
  featured: number;
  rating_avg: number;
  review_count: number;
  created_at: string;
}

function mapPlaceRow(row: Record<string, unknown>): Place {
  let amenities: string[] = [];
  let metadata: PlaceMetadata = {};
  try {
    amenities = JSON.parse((row.amenities_json as string) || '[]');
  } catch {
    amenities = [];
  }
  try {
    metadata = JSON.parse((row.metadata_json as string) || '{}');
  } catch {
    metadata = {};
  }

  const place: Place = {
    id: row.id as string,
    slug: row.slug as string,
    category: row.category as CategorySlug,
    city: row.city as CitySlug,
    districtAr: row.district_ar as string,
    districtEn: row.district_en as string,
    nameAr: row.name_ar as string,
    nameEn: row.name_en as string,
    descriptionAr: row.description_ar as string,
    descriptionEn: row.description_en as string,
    addressAr: row.address_ar as string,
    addressEn: row.address_en as string,
    lat: row.lat as number,
    lng: row.lng as number,
    phone: row.phone as string,
    priceLevel: (row.price_level as 1 | 2 | 3) || 2,
    is24Hours: Boolean(row.is_24_hours),
    openTime: row.open_time as string,
    closeTime: row.close_time as string,
    imageUrl: row.image_url as string,
    amenities,
    metadata,
    verified: Boolean(row.verified),
    featured: Boolean(row.featured),
    ratingAvg: Number(row.rating_avg || 0),
    reviewCount: Number(row.review_count || 0),
    createdAt: row.created_at as string,
  };

  place.isOpenNow = isPlaceOpenNow(place);
  return place;
}

export interface ListPlacesOptions {
  category?: CategorySlug | 'all';
  city?: CitySlug | 'all';
  district?: string;
  q?: string;
  openNow?: boolean;
  amenities?: string[];
  fuelType?: FuelType | 'all';
  hours24?: boolean;
  favoritesOnly?: boolean;
  visitorId?: string;
  sort?: SortOption;
  userLat?: number;
  userLng?: number;
}

export async function listPlaces(options: ListPlacesOptions = {}) {
  const db = getDb();
  const result = await db.execute('SELECT * FROM places');
  const rows = result.rows as unknown as PlaceRow[];
  const favSet = new Set<string>();

  if (options.visitorId) {
    const favResult = await db.execute({
      sql: 'SELECT place_id FROM favorites WHERE visitor_id = ?',
      args: [options.visitorId],
    });
    for (const f of favResult.rows) {
      favSet.add(f.place_id as string);
    }
  }

  const allPlaces = rows.map((row) => {
    const place = mapPlaceRow(row);
    place.isFavorite = favSet.has(place.id);
    if (typeof options.userLat === 'number' && typeof options.userLng === 'number') {
      place.distanceKm = haversineDistanceKm(options.userLat, options.userLng, place.lat, place.lng);
    }
    return place;
  });

  const qNorm = (options.q || '').trim().toLowerCase();

  const matchesContext = (p: Place): boolean => {
    if (options.city && options.city !== 'all' && p.city !== options.city) return false;
    if (options.district && options.district !== 'all') {
      if (p.districtAr !== options.district && p.districtEn !== options.district) return false;
    }
    if (options.favoritesOnly && !p.isFavorite) return false;
    if (options.openNow && !p.isOpenNow) return false;
    if (options.hours24 && !p.is24Hours) return false;
    if (options.amenities && options.amenities.length > 0) {
      for (const am of options.amenities) {
        if (!p.amenities.includes(am)) return false;
      }
    }
    if (options.fuelType && options.fuelType !== 'all') {
      const fuels = p.metadata.fuelTypes || [];
      if (!fuels.includes(options.fuelType)) return false;
    }
    if (qNorm) {
      const haystack = [
        p.nameAr,
        p.nameEn,
        p.descriptionAr,
        p.descriptionEn,
        p.districtAr,
        p.districtEn,
        p.addressAr,
        p.addressEn,
        p.metadata.cuisineAr || '',
        p.metadata.cuisineEn || '',
        p.metadata.specialtyAr || '',
        p.metadata.specialtyEn || '',
        p.metadata.marketTypeAr || '',
        p.metadata.marketTypeEn || '',
        p.is24Hours ? '24 ساعة 24h' : '',
        ...(p.metadata.fuelTypes || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(qNorm)) return false;
    }
    return true;
  };

  const contextFiltered = allPlaces.filter(matchesContext);

  const countsByCategory: Record<CategorySlug | 'all', number> = {
    all: contextFiltered.length,
    restaurants: 0,
    cafes: 0,
    gas_stations: 0,
    entertainment: 0,
    markets: 0,
    malls: 0,
  };

  for (const p of contextFiltered) {
    countsByCategory[p.category] = (countsByCategory[p.category] || 0) + 1;
  }

  let result = contextFiltered;
  if (options.category && options.category !== 'all') {
    result = contextFiltered.filter((p) => p.category === options.category);
  }

  const sortBy = options.sort || 'featured';
  result = [...result].sort((a, b) => {
    if (sortBy === 'nearest') {
      return (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999);
    }
    if (sortBy === 'rating') {
      if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
      return b.reviewCount - a.reviewCount;
    }
    if (sortBy === 'reviews') {
      if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
      return b.ratingAvg - a.ratingAvg;
    }
    if (sortBy === 'price_asc') {
      if (a.priceLevel !== b.priceLevel) return a.priceLevel - b.priceLevel;
      return b.ratingAvg - a.ratingAvg;
    }
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (Boolean(a.isOpenNow) !== Boolean(b.isOpenNow)) return a.isOpenNow ? -1 : 1;
    if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
    return b.reviewCount - a.reviewCount;
  });

  return {
    places: result,
    countsByCategory,
    total: result.length,
  };
}

export async function getPlaceDetail(idOrSlug: string, visitorId?: string, userLat?: number, userLng?: number) {
  const db = getDb();
  const result = await db.execute({
    sql: 'SELECT * FROM places WHERE id = ? OR slug = ? LIMIT 1',
    args: [idOrSlug, idOrSlug],
  });

  const row = result.rows[0] as PlaceRow | undefined;
  if (!row) return null;

  const place = mapPlaceRow(row);
  if (typeof userLat === 'number' && typeof userLng === 'number') {
    place.distanceKm = haversineDistanceKm(userLat, userLng, place.lat, place.lng);
  }

  if (visitorId) {
    const favResult = await db.execute({
      sql: 'SELECT 1 FROM favorites WHERE visitor_id = ? AND place_id = ?',
      args: [visitorId, place.id],
    });
    place.isFavorite = favResult.rows.length > 0;
  }

  const reviewResult = await db.execute({
    sql: 'SELECT * FROM reviews WHERE place_id = ? ORDER BY created_at DESC',
    args: [place.id],
  });

  const reviews: Review[] = reviewResult.rows.map((r) => ({
    id: r.id as string,
    placeId: r.place_id as string,
    authorName: r.author_name as string,
    rating: r.rating as number,
    comment: r.comment as string,
    visitType: r.visit_type as Review['visitType'],
    createdAt: r.created_at as string,
  }));

  const fuelReportResult = await db.execute({
    sql: 'SELECT * FROM fuel_reports WHERE place_id = ? ORDER BY created_at DESC LIMIT 8',
    args: [place.id],
  });

  const fuelReports: FuelReport[] = fuelReportResult.rows.map((f) => ({
    id: f.id as string,
    placeId: f.place_id as string,
    queueStatus: f.queue_status as QueueStatus,
    fuelAvailable: JSON.parse((f.fuel_available_json as string) || '[]'),
    note: f.note as string,
    reporterName: f.reporter_name as string,
    createdAt: f.created_at as string,
  }));

  const nearbyResult = await db.execute({
    sql: 'SELECT * FROM places WHERE city = ? AND id != ? LIMIT 12',
    args: [place.city, place.id],
  });

  const nearby = (nearbyResult.rows as unknown as PlaceRow[])
    .map((nr) => {
      const np = mapPlaceRow(nr);
      np.distanceKm = haversineDistanceKm(place.lat, place.lng, np.lat, np.lng);
      return np;
    })
    .sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999))
    .slice(0, 4);

  return { place, reviews, fuelReports, nearby };
}

export interface CreatePlaceInput {
  category: CategorySlug;
  city: CitySlug;
  districtAr: string;
  districtEn: string;
  nameAr: string;
  nameEn?: string;
  descriptionAr: string;
  descriptionEn?: string;
  addressAr: string;
  addressEn?: string;
  lat: number;
  lng: number;
  phone?: string;
  priceLevel: 1 | 2 | 3;
  is24Hours: boolean;
  openTime: string;
  closeTime: string;
  imageUrl: string;
  amenities: string[];
  metadata: PlaceMetadata;
}

export async function createPlace(input: CreatePlaceInput): Promise<Place> {
  const db = getDb();
  const id = `place-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const baseSlug = (input.nameEn || input.nameAr)
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const slug = `${baseSlug || 'dalil-place'}-${id.slice(-5)}`;
  const nowIso = new Date().toISOString();

  const nameEn = input.nameEn?.trim() || input.nameAr.trim();
  const descriptionEn = input.descriptionEn?.trim() || input.descriptionAr.trim();
  const addressEn = input.addressEn?.trim() || input.addressAr.trim();

  await db.execute({
    sql: `
      INSERT INTO places (
        id, slug, category, city, district_ar, district_en,
        name_ar, name_en, description_ar, description_en,
        address_ar, address_en, lat, lng, phone, price_level,
        is_24_hours, open_time, close_time, image_url,
        amenities_json, metadata_json, verified, featured,
        rating_avg, review_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      id,
      slug,
      input.category,
      input.city,
      input.districtAr.trim(),
      input.districtEn.trim(),
      input.nameAr.trim(),
      nameEn,
      input.descriptionAr.trim(),
      descriptionEn,
      input.addressAr.trim(),
      addressEn,
      input.lat,
      input.lng,
      (input.phone || '').trim(),
      input.priceLevel,
      input.is24Hours ? 1 : 0,
      input.is24Hours ? '00:00' : input.openTime,
      input.is24Hours ? '23:59' : input.closeTime,
      input.imageUrl,
      JSON.stringify(input.amenities),
      JSON.stringify(input.metadata || {}),
      0,
      0,
      0,
      0,
      nowIso,
    ],
  });

  const rowResult = await db.execute({
    sql: 'SELECT * FROM places WHERE id = ?',
    args: [id],
  });
  const row = rowResult.rows[0] as unknown as PlaceRow;
  return mapPlaceRow(row);
}

export async function addReview(
  placeId: string,
  input: { authorName: string; rating: number; comment: string; visitType: Review['visitType'] }
): Promise<{ review: Review; ratingAvg: number; reviewCount: number }> {
  const db = getDb();
  const existing = await db.execute({
    sql: 'SELECT id FROM places WHERE id = ?',
    args: [placeId],
  });
  if (existing.rows.length === 0) {
    throw new Error('Place not found');
  }

  const id = `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nowIso = new Date().toISOString();
  const rating = Math.min(5, Math.max(1, Math.round(input.rating)));

  await db.execute('BEGIN TRANSACTION');
  try {
    await db.execute({
      sql: `INSERT INTO reviews (id, place_id, author_name, rating, comment, visit_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [id, placeId, input.authorName.trim(), rating, input.comment.trim(), input.visitType || 'family', nowIso],
    });

    const statsResult = await db.execute({
      sql: 'SELECT AVG(rating) as avg_rating, COUNT(*) as cnt FROM reviews WHERE place_id = ?',
      args: [placeId],
    });
    const stats = statsResult.rows[0] as { avg_rating: number; cnt: number };

    const ratingAvg = Math.round((stats.avg_rating || 0) * 10) / 10;
    const reviewCount = stats.cnt || 0;

    await db.execute({
      sql: 'UPDATE places SET rating_avg = ?, review_count = ? WHERE id = ?',
      args: [ratingAvg, reviewCount, placeId],
    });

    await db.execute('COMMIT');
    return {
      review: {
        id,
        placeId,
        authorName: input.authorName.trim(),
        rating,
        comment: input.comment.trim(),
        visitType: input.visitType || 'family',
        createdAt: nowIso,
      },
      ratingAvg,
      reviewCount,
    };
  } catch (err) {
    await db.execute('ROLLBACK');
    throw err;
  }
}

export async function addFuelReport(
  placeId: string,
  input: { queueStatus: QueueStatus; fuelAvailable: FuelType[]; note?: string; reporterName?: string }
): Promise<{ report: FuelReport; updatedPlace: Place }> {
  const db = getDb();
  const rowResult = await db.execute({
    sql: 'SELECT * FROM places WHERE id = ?',
    args: [placeId],
  });
  const row = rowResult.rows[0] as PlaceRow | undefined;
  if (!row) throw new Error('Place not found');

  const id = `fr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nowIso = new Date().toISOString();
  const reporterName = (input.reporterName || '').trim() || 'مستخدم دليل';
  const note = (input.note || '').trim();

  let currentMeta: PlaceMetadata = {};
  try {
    currentMeta = JSON.parse((row.metadata_json as string) || '{}');
  } catch {
    currentMeta = {};
  }

  const nextMeta: PlaceMetadata = {
    ...currentMeta,
    queueStatus: input.queueStatus,
    fuelTypes: input.fuelAvailable.length > 0 ? input.fuelAvailable : currentMeta.fuelTypes,
    lastQueueUpdate: 'الآن',
  };

  await db.execute('BEGIN TRANSACTION');
  try {
    await db.execute({
      sql: `INSERT INTO fuel_reports (id, place_id, queue_status, fuel_available_json, note, reporter_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [id, placeId, input.queueStatus, JSON.stringify(input.fuelAvailable), note, reporterName, nowIso],
    });

    await db.execute({
      sql: 'UPDATE places SET metadata_json = ? WHERE id = ?',
      args: [JSON.stringify(nextMeta), placeId],
    });
    await db.execute('COMMIT');
  } catch (err) {
    await db.execute('ROLLBACK');
    throw err;
  }

  const updatedRowResult = await db.execute({
    sql: 'SELECT * FROM places WHERE id = ?',
    args: [placeId],
  });
  return {
    report: {
      id,
      placeId,
      queueStatus: input.queueStatus,
      fuelAvailable: input.fuelAvailable,
      note,
      reporterName,
      createdAt: nowIso,
    },
    updatedPlace: mapPlaceRow(updatedRowResult.rows[0]),
  };
}

export async function toggleFavorite(visitorId: string, placeId: string): Promise<{ isFavorite: boolean; favorites: string[] }> {
  const db = getDb();
  const existsResult = await db.execute({
    sql: 'SELECT 1 FROM favorites WHERE visitor_id = ? AND place_id = ?',
    args: [visitorId, placeId],
  });

  if (existsResult.rows.length > 0) {
    await db.execute({
      sql: 'DELETE FROM favorites WHERE visitor_id = ? AND place_id = ?',
      args: [visitorId, placeId],
    });
  } else {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO favorites (visitor_id, place_id, created_at) VALUES (?, ?, ?)',
      args: [visitorId, placeId, new Date().toISOString()],
    });
  }

  const favResult = await db.execute({
    sql: 'SELECT place_id FROM favorites WHERE visitor_id = ?',
    args: [visitorId],
  });

  return {
    isFavorite: existsResult.rows.length === 0,
    favorites: favResult.rows.map((r) => r.place_id as string),
  };
}

export async function getFavorites(visitorId: string): Promise<string[]> {
  const db = getDb();
  const favResult = await db.execute({
    sql: 'SELECT place_id FROM favorites WHERE visitor_id = ?',
    args: [visitorId],
  });
  return favResult.rows.map((r) => r.place_id as string);
}

export async function getHealthStats() {
  const db = getDb();
  const placesResult = await db.execute('SELECT COUNT(*) as cnt FROM places');
  const reviewsResult = await db.execute('SELECT COUNT(*) as cnt FROM reviews');
  return {
    status: 'ok',
    placesCount: (placesResult.rows[0] as { cnt: number }).cnt,
    reviewsCount: (reviewsResult.rows[0] as { cnt: number }).cnt,
    dbType: USE_TURSO ? 'turso' : 'local-sqlite',
  };
}
