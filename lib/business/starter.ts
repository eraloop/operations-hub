/**
 * Ready-made examples for a new catalog, in the language the business writes to its customers in. Only names and times: no price is ever
 * invented (the price is hidden until the owner sets it), and every example is added switched OFF, so that nothing a business does not offer
 * ever shows to customers. The owner turns on what they offer, sets prices, and deletes the rest. Plain code.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

export type StarterSet = 'beauty' | 'shop'

export interface StarterCategory {
  name: string
  kind: 'service' | 'product'
  items: { name: string; minutes?: number }[]
}

const BEAUTY: Record<CustomerLanguage, StarterCategory[]> = {
  en: [
    { name: 'Braids and twists', kind: 'service', items: [{ name: 'Knotless braids', minutes: 240 }, { name: 'Box braids', minutes: 240 }, { name: 'Cornrows', minutes: 120 }, { name: 'Twists', minutes: 180 }, { name: 'Crochet braids', minutes: 150 }] },
    { name: 'Hair care', kind: 'service', items: [{ name: 'Wash and blow-dry', minutes: 60 }, { name: 'Deep conditioning treatment', minutes: 60 }, { name: 'Haircut', minutes: 45 }, { name: 'Hair colour', minutes: 120 }] },
    { name: 'Nails', kind: 'service', items: [{ name: 'Manicure', minutes: 45 }, { name: 'Pedicure', minutes: 60 }, { name: 'Gel nails', minutes: 90 }] },
    { name: 'Lashes, brows and make-up', kind: 'service', items: [{ name: 'Lash extensions', minutes: 120 }, { name: 'Brow shaping', minutes: 30 }, { name: 'Day make-up', minutes: 60 }, { name: 'Bridal make-up', minutes: 120 }] },
    { name: 'Barber', kind: 'service', items: [{ name: 'Men’s haircut', minutes: 30 }, { name: 'Beard trim', minutes: 20 }] },
    { name: 'Hair and skin products', kind: 'product', items: [{ name: 'Braid spray' }, { name: 'Edge control' }, { name: 'Hair oil' }, { name: 'Shampoo' }] },
  ],
  fr: [
    { name: 'Tresses et twists', kind: 'service', items: [{ name: 'Tresses knotless', minutes: 240 }, { name: 'Box braids', minutes: 240 }, { name: 'Tresses collées', minutes: 120 }, { name: 'Twists', minutes: 180 }, { name: 'Crochet braids', minutes: 150 }] },
    { name: 'Soins des cheveux', kind: 'service', items: [{ name: 'Shampoing et brushing', minutes: 60 }, { name: 'Soin profond', minutes: 60 }, { name: 'Coupe', minutes: 45 }, { name: 'Coloration', minutes: 120 }] },
    { name: 'Ongles', kind: 'service', items: [{ name: 'Manucure', minutes: 45 }, { name: 'Pédicure', minutes: 60 }, { name: 'Ongles en gel', minutes: 90 }] },
    { name: 'Cils, sourcils et maquillage', kind: 'service', items: [{ name: 'Extensions de cils', minutes: 120 }, { name: 'Restructuration des sourcils', minutes: 30 }, { name: 'Maquillage de jour', minutes: 60 }, { name: 'Maquillage de mariée', minutes: 120 }] },
    { name: 'Barbier', kind: 'service', items: [{ name: 'Coupe homme', minutes: 30 }, { name: 'Taille de la barbe', minutes: 20 }] },
    { name: 'Produits cheveux et peau', kind: 'product', items: [{ name: 'Spray pour tresses' }, { name: 'Gel contour' }, { name: 'Huile capillaire' }, { name: 'Shampoing' }] },
  ],
}

const SHOP: Record<CustomerLanguage, StarterCategory[]> = {
  en: [
    { name: 'Phones', kind: 'product', items: [{ name: 'Smartphone' }, { name: 'Phone case' }, { name: 'Screen protector' }] },
    { name: 'Laptops and computers', kind: 'product', items: [{ name: 'Laptop' }, { name: 'Laptop bag' }, { name: 'Mouse and keyboard' }] },
    { name: 'Chargers and cables', kind: 'product', items: [{ name: 'Phone charger' }, { name: 'Laptop charger' }, { name: 'Power bank' }, { name: 'USB cable' }] },
    { name: 'Clothes and shoes', kind: 'product', items: [{ name: 'Shirt' }, { name: 'Dress' }, { name: 'Shoes' }] },
    { name: 'Repairs and services', kind: 'service', items: [{ name: 'Repair', minutes: 60 }, { name: 'Installation', minutes: 60 }] },
  ],
  fr: [
    { name: 'Téléphones', kind: 'product', items: [{ name: 'Smartphone' }, { name: 'Coque de téléphone' }, { name: 'Protège-écran' }] },
    { name: 'Ordinateurs', kind: 'product', items: [{ name: 'Ordinateur portable' }, { name: 'Sacoche d’ordinateur' }, { name: 'Souris et clavier' }] },
    { name: 'Chargeurs et câbles', kind: 'product', items: [{ name: 'Chargeur de téléphone' }, { name: 'Chargeur d’ordinateur' }, { name: 'Batterie externe' }, { name: 'Câble USB' }] },
    { name: 'Vêtements et chaussures', kind: 'product', items: [{ name: 'Chemise' }, { name: 'Robe' }, { name: 'Chaussures' }] },
    { name: 'Réparations et services', kind: 'service', items: [{ name: 'Réparation', minutes: 60 }, { name: 'Installation', minutes: 60 }] },
  ],
}

/** The examples of a set, in a language. */
export const starterCatalog = (set: StarterSet, language: CustomerLanguage): StarterCategory[] => (set === 'beauty' ? BEAUTY : SHOP)[language === 'fr' ? 'fr' : 'en']

/** What to offer first for a kind of business. */
export const startersFor = (kind: 'beauty' | 'shop' | 'both' | null): StarterSet[] => (kind === 'beauty' ? ['beauty'] : kind === 'shop' ? ['shop'] : ['beauty', 'shop'])

/** Two names are the same when they differ only in case, accents, apostrophe style or spaces ("Pédicure" and "Pedicure", "Men’s" and "Men's"). */
export function sameName(a: string, b: string): boolean {
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()
  return fold(a) === fold(b)
}

/**
 * What is not in the catalog yet, from examples: categories and items are matched by name, in any case, so that adding twice, or after the
 * owner made some by hand, never doubles anything. Returns what to add: categories to make (with their items), and items to put in
 * categories that exist already.
 */
export function missingFromCatalog(
  wanted: StarterCategory[],
  existing: { categories: { id: string; name: string }[]; items: { categoryId: string; name: string }[] },
): { newCategories: StarterCategory[]; moreItems: { categoryId: string; kind: 'service' | 'product'; items: StarterCategory['items'] }[] } {
  const same = sameName
  const newCategories: StarterCategory[] = []
  const moreItems: { categoryId: string; kind: 'service' | 'product'; items: StarterCategory['items'] }[] = []
  for (const category of wanted) {
    const there = existing.categories.find((c) => same(c.name, category.name))
    if (!there) {
      newCategories.push(category)
      continue
    }
    const items = category.items.filter((item) => !existing.items.some((e) => e.categoryId === there.id && same(e.name, item.name)))
    if (items.length > 0) moreItems.push({ categoryId: there.id, kind: category.kind, items })
  }
  return { newCategories, moreItems }
}
