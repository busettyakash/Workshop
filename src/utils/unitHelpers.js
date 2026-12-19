// Production UOM List for dropdowns across the application
export const UOM_ALIASES = Object.freeze({
  weight: ['kgs', 'kg', 'kilogram', 'kilograms', 'gm', 'g', 'gram', 'grams'],
  volume: ['litres', 'litre', 'ltr', 'ltrs', 'liter', 'liters', 'l', 'ml', 'milliliter', 'milliliters'],
  length: ['meters', 'meter', 'mtr', 'mtrs', 'm', 'metre', 'metres', 'ft', 'feet', 'foot'],
  package: ['box', 'boxes', 'pack', 'packs', 'pkt', 'ctn', 'carton', 'cartons'],
  count: ['pcs', 'pc', 'pieces', 'piece', 'doz', 'dozen', 'count', 'set', 'sets'],
});

export const DIRECT_MEASURE_UNIT_NAMES = new Set([
  ...UOM_ALIASES.weight,
  ...UOM_ALIASES.volume,
  ...UOM_ALIASES.length,
  'piece', 'pieces', 'pc', 'pcs', 'unit', 'units'
]);

/** Resolves canonical `package_quantity` with backward compatibility for legacy `bag_weight`. */
export const getPackageQuantity = (item, fallback = 1) => {
  const raw = item?.package_quantity ?? item?.packageQuantity ?? item?.bag_weight ?? item?.bagWeight;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const getDynamicFieldLabels = (unit) => {
  const u = String(unit || '').toLowerCase().trim()

  if (UOM_ALIASES.weight.slice(0, 4).includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (kg) *',
      packWeightLabel: 'Package Quantity (kg) *',
      priceCoversLabel: 'Price Covers (kg)',
      stockQtyLabel: 'Stock Quantity (Bags)',
      short: 'kg',
      unitName: 'Kilogram'
    }
  }

  if (UOM_ALIASES.volume.slice(0, 7).includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (L) *',
      packWeightLabel: 'Package Quantity (L) *',
      priceCoversLabel: 'Price Covers (L)',
      stockQtyLabel: 'Stock Quantity (Drums)',
      short: 'L',
      unitName: 'Liter'
    }
  }

  if (UOM_ALIASES.length.slice(0, 5).includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (mtr) *',
      packWeightLabel: 'Package Quantity (mtr) *',
      priceCoversLabel: 'Price Covers (mtr)',
      stockQtyLabel: 'Stock Quantity (Rolls)',
      short: 'mtr',
      unitName: 'Meter'
    }
  }

  if (UOM_ALIASES.length.slice(5).includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (ft) *',
      packWeightLabel: 'Package Quantity (ft) *',
      priceCoversLabel: 'Price Covers (ft)',
      stockQtyLabel: 'Stock Quantity (Bundles)',
      short: 'ft',
      unitName: 'Feet'
    }
  }

  if (UOM_ALIASES.package.includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (items/box) *',
      packWeightLabel: 'Package Quantity (items/box) *',
      priceCoversLabel: 'Price Covers (Box)',
      stockQtyLabel: 'Stock Quantity (Boxes)',
      short: 'box',
      unitName: 'Box'
    }
  }

  if (UOM_ALIASES.count.slice(-2).includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (sets) *',
      packWeightLabel: 'Package Quantity (sets) *',
      priceCoversLabel: 'Price Covers (Set)',
      stockQtyLabel: 'Stock Quantity (Sets)',
      short: 'set',
      unitName: 'Set'
    }
  }

  if (UOM_ALIASES.count.includes(u)) {
    return {
      packageQtyLabel: 'Package Quantity (pcs) *',
      packWeightLabel: 'Package Quantity (pcs) *',
      priceCoversLabel: 'Price Covers (Pieces)',
      stockQtyLabel: 'Stock Quantity (pcs)',
      short: 'pcs',
      unitName: 'Piece'
    }
  }

  return {
    packageQtyLabel: 'Package Quantity *',
    packWeightLabel: 'Package Quantity *',
    priceCoversLabel: 'Price Covers',
    stockQtyLabel: 'Stock Quantity',
    short: unit || 'unit',
    unitName: unit || 'Unit'
  }
}

function resolveWeightBulkDetails(u) {
  if (UOM_ALIASES.weight.slice(0, 4).includes(u)) {
    return {
      isBulk: true,
      category: 'weight',
      type: 'weight',
      label: 'Package Quantity (kg)',
      short: 'kg',
      name: 'Bag',
      pluralName: 'Bags',
      unitName: 'Kilogram',
    };
  }
  if (UOM_ALIASES.weight.slice(4).includes(u)) {
    return {
      isBulk: false,
      category: 'weight',
      type: 'weight',
      label: 'Package Quantity (g)',
      short: 'g',
      name: 'Pack',
      pluralName: 'Packs',
      unitName: 'Gram'
    };
  }
  return null;
}

function resolveVolumeBulkDetails(u) {
  if (UOM_ALIASES.volume.slice(0, 7).includes(u)) {
    return {
      isBulk: true,
      category: 'volume',
      type: 'volume',
      label: 'Package Quantity (Liters)',
      short: 'ltr',
      name: 'Drum',
      pluralName: 'Drums',
      unitName: 'Liter',
    };
  }
  if (UOM_ALIASES.volume.slice(7).includes(u)) {
    return {
      isBulk: false,
      category: 'volume',
      type: 'volume',
      label: 'Package Quantity (ml)',
      short: 'ml',
      name: 'Bottle',
      pluralName: 'Bottles',
      unitName: 'Milliliter'
    };
  }
  return null;
}

function resolveLengthBulkDetails(u) {
  if (UOM_ALIASES.length.slice(0, 5).includes(u)) {
    return {
      isBulk: true,
      category: 'length',
      type: 'length',
      label: 'Package Quantity (Meters)',
      short: 'mtr',
      name: 'Roll',
      pluralName: 'Rolls',
      unitName: 'Meter',
    };
  }
  if (UOM_ALIASES.length.slice(5).includes(u)) {
    return {
      isBulk: true,
      category: 'length',
      type: 'length',
      label: 'Package Quantity (Feet)',
      short: 'ft',
      name: 'Bundle',
      pluralName: 'Bundles',
      unitName: 'Feet'
    };
  }
  return null;
}

function resolvePackageBulkDetails(u) {
  if (UOM_ALIASES.package.includes(u)) {
    return {
      isBulk: true,
      category: 'package',
      type: 'pack',
      label: 'Package Quantity (Items/Box)',
      short: 'box',
      name: 'Box',
      pluralName: 'Boxes',
      unitName: 'Box',
    };
  }
  if (UOM_ALIASES.count.slice(4, 6).includes(u)) {
    return {
      isBulk: true,
      category: 'count',
      type: 'pack',
      label: 'Package Quantity (Items/Dozen)',
      short: 'doz',
      name: 'Dozen',
      pluralName: 'Dozen',
      unitName: 'Dozen',
    };
  }
  return null;
}

export const getBulkUnitDetails = (unit, unitName = '') => {
  if (!unit && !unitName) return null;
  const rawUnit = String(unit || '').trim();
  const u = rawUnit.toLowerCase();

  const base = resolveWeightBulkDetails(u) ||
    resolveVolumeBulkDetails(u) ||
    resolveLengthBulkDetails(u) ||
    resolvePackageBulkDetails(u) ||
    null;

  const customForms = unitName ? resolveUnitNameForms(unitName) : null;
  if (!base) {
    if (!customForms) return null;
    return {
      isBulk: false,
      category: 'custom',
      type: 'custom',
      label: `Package Quantity (${rawUnit || 'unit'})`,
      short: rawUnit || 'unit',
      name: customForms.singular,
      pluralName: customForms.plural,
      unitName: String(unitName).trim(),
    };
  }

  return {
    ...base,
    short: rawUnit || base.short,
    ...(customForms ? {
      name: customForms.singular,
      pluralName: customForms.plural,
      unitName: String(unitName).trim(),
    } : {}),
  };
};

export const resolveProductUnitDisplay = (item) => {
  const rawCode = String(item?.unit || '').trim();
  const rawName = String(item?.unit_name || '').trim();
  const bulk = getBulkUnitDetails(rawCode, rawName);
  const code = rawCode || bulk?.short || '';
  const customForms = rawName ? resolveUnitNameForms(rawName) : null;
  const name = customForms?.singular || bulk?.name || code;
  const pluralName = customForms?.plural || bulk?.pluralName || name;
  return {
    code,
    name,
    pluralName,
    bulk,
    hasExplicitUnit: Boolean(rawCode || rawName || bulk),
  };
};

// Calculates accurate per-kg and per-pack pricing regardless of bulk lot input size
export const calculateUnitPricing = (price, basePrice, bagWeight = 1, _unit = '') => {
  const p = Number.parseFloat(price || 0);
  const bp = Number.parseFloat(basePrice || price || 0);
  const bw = Number.parseFloat(bagWeight || 1);

  if (p <= 0 || bw <= 0) {
    return { perKgPrice: '0.00', perPackPrice: '0.00', packWeight: bw, totalKg: bw, packCount: 1 };
  }

  // Base rate per kg from initial base price
  const baseRatePerKg = bp / bw;

  // Find the multiplier m (1 to 25 bags) of bw that yields per-kg price closest to baseRatePerKg
  let bestM = 1;
  let minDiff = Math.abs((p / bw) - baseRatePerKg);

  for (let m = 1; m <= 25; m++) {
    const candidateRate = p / (m * bw);
    const diff = Math.abs(candidateRate - baseRatePerKg);
    if (diff < minDiff) {
      minDiff = diff;
      bestM = m;
    }
  }

  const totalKg = bestM * bw;
  const perKgPrice = (p / totalKg).toFixed(2);
  const perPackPrice = ((p / totalKg) * bw).toFixed(2);

  return {
    perKgPrice,
    perPackPrice,
    packWeight: bw,
    totalKg,
    packCount: bestM
  };
};

// Formatter helper to get clear production unit text string
export const formatProductUnitPrice = (price, unit, packCapacity = 1) => {
  const p = Number.parseFloat(price || 0);
  const cap = Number.parseFloat(packCapacity || 1);
  const details = getBulkUnitDetails(unit);

  if (details && cap > 1) {
    const unitPrice = (p / cap).toFixed(2);
    return `${cap}${details.short} ${details.name} • ₹${unitPrice}/${details.short}`;
  }
  return details ? `₹${p.toFixed(2)} / ${details.short}` : `₹${p.toFixed(2)} / ${unit || ''}`;
};

function resolveUnitNameForms(unitName) {
  const clean = String(unitName || '').trim();
  if (!clean) return null;
  const low = clean.toLowerCase();
  const irregular = {
    box: { singular: 'Box', plural: 'Boxes' },
    boxes: { singular: 'Box', plural: 'Boxes' },
    dozen: { singular: 'Dozen', plural: 'Dozen' },
    doz: { singular: 'Dozen', plural: 'Dozen' },
    pcs: { singular: 'Piece', plural: 'Pieces' },
    piece: { singular: 'Piece', plural: 'Pieces' },
    pieces: { singular: 'Piece', plural: 'Pieces' },
  };
  if (irregular[low]) return irregular[low];
  if (low.endsWith('s') && low.length > 2) {
    return { singular: clean.slice(0, -1), plural: clean };
  }
  return { singular: clean, plural: clean };
}

/** Returns true for container UOMs (e.g. Bags, Boxes, Rolls) and false for direct measurement UOMs (e.g. Kilograms). */
export const isContainerUomName = (unitName) => {
  const clean = String(unitName || '').trim().toLowerCase();
  if (!clean) return true;
  return !DIRECT_MEASURE_UNIT_NAMES.has(clean);
};

function resolveScalarUnitDisplay(customForms, qty, unitCode) {
  if (!customForms) return unitCode || '';
  return qty === 1 ? customForms.singular : customForms.plural;
}

export const formatStockDisplay = (stock, bagWeight = 1, unit = '', looseKg = 0, unitName = '') => {
  if (stock === undefined || stock === null) return '0';
  const numStock = Number.parseFloat(stock);
  const bw = Number.parseFloat(bagWeight) || 1;
  const passedLoose = Number.parseFloat(looseKg || 0);

  if (Number.isNaN(numStock) && Number.isNaN(passedLoose)) return '0';

  const validStock = Number.isNaN(numStock) ? 0 : numStock;
  const unitCode = String(unit || '').trim();
  const customForms = resolveUnitNameForms(unitName);
  const isContainer = isContainerUomName(unitName);

  // If bagWeight > 1 for a container UOM (like a 50kg Bag or 200L Drum), format with container + loose
  if (isContainer && bw > 1) {
    const bulkUnit = getBulkUnitDetails(unitCode);
    const fullBags = Math.floor(validStock);
    let looseQty = passedLoose > 0 ? passedLoose : (validStock - fullBags) * bw;
    looseQty = Math.round(looseQty * 100) / 100;

    const containerName = customForms?.singular || bulkUnit?.name || 'Pack';
    const containerPlural = customForms?.plural || bulkUnit?.pluralName || containerName;
    const looseUnitLabel = unitCode || bulkUnit?.short || 'unit';

    const packLabel = fullBags === 1 ? containerName : containerPlural;

    if (looseQty > 0 && fullBags > 0) {
      return `${fullBags} ${packLabel} ${looseQty} ${looseUnitLabel}`;
    } else if (fullBags > 0) {
      return `${fullBags} ${packLabel}`;
    } else if (looseQty > 0) {
      return `${looseQty} ${looseUnitLabel}`;
    } else {
      return `0 ${packLabel}`;
    }
  }

  // Standard non-bulk item (or bagWeight <= 1): Display exact stock amount + unitName (or UOM code)
  const totalStock = validStock + Math.max(passedLoose, 0);
  const displayUnit = resolveScalarUnitDisplay(customForms, totalStock, unitCode);
  return `${totalStock} ${displayUnit}`;
};

export const formatStockDisplayFromBase = (totalBaseQty, bagWeight = 1, unit = '', unitName = '') => {
  if (totalBaseQty === undefined || totalBaseQty === null) return '0';
  const total = Number.parseFloat(totalBaseQty);
  if (Number.isNaN(total)) return '0';

  const bw = Number.parseFloat(bagWeight) || 1;
  const unitCode = String(unit || '').trim();
  const customForms = resolveUnitNameForms(unitName);

  if (isContainerUomName(unitName) && bw > 1) {
    const bulkUnit = getBulkUnitDetails(unitCode) || { name: 'Pack', pluralName: 'Packs' };
    const fullBags = Math.floor(total / bw);
    let looseQty = Math.round((total % bw) * 100) / 100;
    const containerName = customForms?.singular || bulkUnit.name || 'Pack';
    const containerPlural = customForms?.plural || bulkUnit.pluralName || containerName;
    const looseUnitLabel = unitCode || bulkUnit?.short || 'unit';

    const packLabel = fullBags === 1 ? containerName : containerPlural;

    if (looseQty > 0 && fullBags > 0) {
      return `${fullBags} ${packLabel} ${looseQty} ${looseUnitLabel}`;
    } else if (fullBags > 0) {
      return `${fullBags} ${packLabel}`;
    } else if (looseQty > 0) {
      return `${looseQty} ${looseUnitLabel}`;
    } else {
      return `0 ${packLabel}`;
    }
  }

  const displayUnit = resolveScalarUnitDisplay(customForms, total, unitCode);
  return `${total} ${displayUnit}`;
};

export const getPackageQuantityLabel = (unit) => getDynamicFieldLabels(unit).packageQtyLabel.replace(' *', '');

export const getPackWeightLabel = getPackageQuantityLabel;

export const getPriceCoversLabel = (unit) => getDynamicFieldLabels(unit).priceCoversLabel;

export const getStockQuantityLabel = (unit) => getDynamicFieldLabels(unit).stockQtyLabel;

const BASE_RATE_UNITS = new Set([
  'kg', 'kgs', 'kilogram', 'kilograms', 'gm', 'g', 'gram', 'grams',
  'ltr', 'ltrs', 'l', 'litre', 'litres', 'liter', 'liters', 'ml',
  'mtr', 'mtrs', 'm', 'meter', 'meters', 'metre', 'metres',
  'pc', 'pcs', 'piece', 'pieces', 'unit', 'units',
]);

/** Formats the unit label for a rate line without duplicating pack size onto base units. */
export const formatRateUnitLabel = (rawUnit, bagWeight = 1, uomShort = '', fallbackPackLabel = '') => {
  const bw = Number.parseFloat(bagWeight || 1);
  const rawStr = String(rawUnit || '').trim();
  const rawLower = rawStr.toLowerCase();
  const singular = rawStr.replace(/s$/i, '');
  const lower = singular.toLowerCase();
  const shortLower = String(uomShort || '').toLowerCase().replace(/s$/, '');

  if (lower && (lower === shortLower || BASE_RATE_UNITS.has(lower) || BASE_RATE_UNITS.has(rawLower))) {
    return singular || shortLower || 'unit';
  }

  if (rawStr && (rawStr.includes('(') || (bw > 1 && rawStr.toLowerCase().includes(`${bw}`)))) {
    return rawStr;
  }

  const label = singular || fallbackPackLabel;
  return bw > 1 && uomShort ? `${bw}${uomShort} ${label}` : label;
};
