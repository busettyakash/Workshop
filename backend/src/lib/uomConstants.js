export const UOM_ALIASES = {
  weight: ['kilogram', 'kilograms', 'kg', 'kgs', 'gram', 'grams', 'g', 'gm'],
  volume: ['liter', 'liters', 'litre', 'litres', 'ltr', 'ltrs', 'l', 'milliliter', 'milliliters', 'ml'],
  length: ['meter', 'meters', 'metre', 'metres', 'mtr', 'mtrs', 'm', 'feet', 'foot', 'ft'],
  package: ['box', 'boxes', 'carton', 'cartons', 'ctn', 'pack', 'packs'],
  count: ['piece', 'pieces', 'pc', 'pcs', 'unit', 'units', 'doz', 'dozen', 'set', 'sets'],
  container: ['bag', 'bags', 'drum', 'drums'],
}

export const DIRECT_MEASURE_UNIT_LIST = [
  ...UOM_ALIASES.weight,
  ...UOM_ALIASES.volume,
  ...UOM_ALIASES.length,
  ...UOM_ALIASES.count.slice(0, 6),
]
