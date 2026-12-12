import { PrismaClient, type category } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const prisma = new PrismaClient();
const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const oldHost = 'fdrbqgoeldzocifluxcw.supabase.co';

// Illustrative PHP prices and local hours only fill gaps in the LGU import.
function profile(main_category: category, subcategory_name: string, min: number, max: number,
  open: string, close: string, ...photos: string[]) {
  return { category: { main_category, subcategory_name }, min, max, open, close, photos };
}

function classify(name: string, description: string) {
  // Named landmarks take precedence over incidental mentions in descriptions.
  if (/hotel|resort|cabin/i.test(name))
    return profile('accommodation', 'Hotels & Resorts', 900, 3500, '00:00', '23:59', '1566073771259-6a8506099945', '1582719508461-905c673771fd');
  if (/museo|puzzle mansion/i.test(name))
    return profile('tours_activities', 'Cultural & Heritage Tours', 100, 300, '09:00', '17:00', '1561214115-f2f134cc4912');
  if (/sky ranch/i.test(name))
    return profile('tours_activities', 'Theme Parks & Attractions', 100, 700, '10:00', '21:00', '1533105079780-92b9be482077');
  if (/park|grove|\batv\b|yacht/i.test(name))
    return profile('tours_activities', 'Nature & Adventure', 50, 500, '08:00', '17:00', '1501785888041-af3ef285b470', '1502086223501-7ea6ecd79368');
  if (/pharmacy|\bdrug\b/i.test(name))
    return profile('wellness_medical', 'Pharmacies', 50, 300, '08:00', '21:00', '1576091160399-112ba8d25d1d');
  if (/events place/i.test(name))
    return profile('events_experiences', 'Event Venues', 1000, 5000, '09:00', '21:00', '1511795409834-ef04bbd61622');
  if (/bike|motorcycle/i.test(name))
    return profile('transport_transfers', 'Motorbike / Bicycle Rentals', 200, 800, '08:00', '18:00', '1485965120184-e220f721d03e');
  if (/rotonda|highway|olivarez plaza/i.test(name))
    return profile('transport_transfers', 'Bus Stops', 0, 200, '05:00', '22:00', '1476514525535-07fb3b4ae5f1');
  if (/travel/i.test(name))
    return profile('travel_services', 'Travel Agencies / Package Providers', 500, 2000, '09:00', '17:00', '1488646953014-85cb44e25828');
  if (/coworking/i.test(description))
    return profile('travel_services', 'Coworking Spaces', 100, 500, '08:00', '20:00', '1497366811353-6870744d04b2');
  if (/pasalubong|souvenir|native products|pastulan/i.test(name))
    return profile('shopping_souvenirs', 'Souvenir Shops', 50, 500, '08:00', '19:00', '1513889961551-628c1e5e2ee9');
  if (/convenience store/i.test(name))
    return profile('shopping_souvenirs', 'Specialty Stores', 0, 200, '00:00', '23:59', '1441986300917-64674bd600d8');
  if (/caf[eé]|coffee/i.test(`${name} ${description}`))
    return profile('food_drinks', 'Cafés', 100, 350, '07:00', '20:00', '1554118811-1e0d58224f24');
  if (/restaurant|bulalo|cuisine/i.test(`${name} ${description}`))
    return profile('food_drinks', 'Restaurants & Cafés', 150, 500, '07:00', '21:00', '1555396273-367ea4eb4db5', '1517248135467-4c7edcad34c4');
  throw new Error(`No demo category for ${name}`);
}

async function seed() {
  const source = new URL('../data/lgu_businesses.json', import.meta.url);
  const imported = z.array(z.object({ name: z.string(), description: z.string(), city: z.string() }))
    .parse(JSON.parse(readFileSync(source, 'utf8')));
  const businesses = await prisma.business.findMany({
    where: { city: 'Tagaytay City', status: 'LGU_REGISTERED', claimed_by_user_id: null,
      name: { in: imported.map(row => row.name) } },
    include: { business_category: true, business_hours: true },
  });
  if (!businesses.length) throw new Error('No Tagaytay LGU Businesses found. Run seed:lgu first.');
  let changed = 0;
  for (const business of businesses) {
    const index = imported.findIndex(row => row.name === business.name && row.city === business.city);
    const demo = classify(business.name, imported[index].description);
    const { subcategory_id } = await prisma.subcategory.upsert({
      where: { main_category_subcategory_name: demo.category }, create: demo.category, update: {},
    });
    const links = business.business_category;
    const linked = links.some(link => link.subcategory_id === subcategory_id);
    const replacePicture = !business.picture || business.picture.includes(oldHost);
    const missingHours = !business.business_hours.length;
    if (linked && !replacePicture && !missingHours && business.min_price != null && business.max_price != null) continue;

    const photo = demo.photos[index % demo.photos.length];
    await prisma.business.update({
      where: { business_id: business.business_id },
      data: {
        min_price: business.min_price ?? Math.min(demo.min, business.max_price ?? demo.min),
        max_price: business.max_price ?? Math.max(demo.max, business.min_price ?? demo.max),
        picture: replacePicture ? JSON.stringify({ secure_url: [`https://images.unsplash.com/photo-${photo}?w=800`] }) : undefined,
        // Repair the previous keyword seeder's single wrong link in place.
        business_category: linked ? undefined : links.length === 1
          ? { update: { where: { category_id: links[0].category_id }, data: { subcategory_id } } }
          : { create: { subcategory_id } },
        business_hours: missingHours ? { createMany: { data: days.map(day_of_week => ({
          day_of_week,
          open_time: new Date(`1970-01-01T${demo.open}:00Z`),
          close_time: new Date(`1970-01-01T${demo.close}:00Z`),
        })) } } : undefined,
      },
    });
    changed++;
  }
  console.log(`Tagaytay LGU Businesses: ${businesses.length} matched, ${changed} updated.`);
}

try {
  await seed();
} finally {
  await prisma.$disconnect();
}
