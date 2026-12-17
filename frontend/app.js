/* global React, ReactDOM */
const APP_VERSION = 'v77';
const APP_CHECKSUM = 'cart-persist-scan-history-bill-v43';
(function() {
  var stored = null;
  try { stored = localStorage.getItem('faislabadi-pos-version'); } catch(_) {}
  if (stored && stored !== APP_CHECKSUM) {
    try { localStorage.removeItem('faislabadi-pos-session'); } catch(_) {}
  }
  try { localStorage.setItem('faislabadi-pos-version', APP_CHECKSUM); } catch(_) {}
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistration().then(function(reg) {
      if (reg && reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        window.location.reload();
      }
    });
  }
})();
const { useEffect, useMemo, useState } = React;
const h = React.createElement;

const pages = [
  ['dashboard', 'Dashboard'],
  ['pos', 'Point of Sale'],
  ['products', 'Products'],
  ['warehouse', 'Warehouse'],
  ['inventory', 'Inventory'],
  ['purchases', 'Purchases'],
  ['customers', 'Customers and Udhar'],
  ['returns', 'Product Returns'],
  ['reports', 'Reports'],
  ['users', 'Users and Audit'],
  ['settings', 'Settings and Backups']
];

const pagePermissions = {
  dashboard: 'dashboard',
  pos: 'pos',
  products: 'products',
  warehouse: 'warehouse',
  inventory: 'inventory',
  purchases: 'purchases',
  customers: 'customers',
  returns: 'returns:create',
  reports: 'reports',
  reportsown: 'reports:own',
  users: 'users',
  settings: 'settings'
};

function canSee(user, pageId) {
  if (!user) return false;
  const role = user.role;
  const allowed = role === 'Admin' ? ['*'] : role === 'Manager' ? permissionsList.Manager : permissionsList.Cashier;
  if (allowed.includes('*')) return true;
  const needed = pagePermissions[pageId];
  if (pageId === 'reports') return allowed.includes('reports') || allowed.includes('reports:own');
  return allowed.includes(needed);
}

const permissionsList = {
  Admin: ['*'],
  Manager: ['dashboard', 'pos', 'products', 'warehouse', 'inventory', 'purchases', 'customers', 'udhar', 'returns', 'reports', 'settings', 'backups'],
  Cashier: ['dashboard', 'pos', 'customers', 'reports:own', 'returns:create']
};

const stateKey = 'faislabadi-pos-session';
const queueKey = 'faislabadi-pos-offline-sales';
// Udhaar payments, new udhaar entries and returns recorded while offline. Same idea as the sales
// queue: keep the entry on this device, hand it to /api/sync when the network is back. Every entry
// carries a clientId so the server records it once even if it is sent twice.
const actionQueueKey = 'faislabadi-pos-offline-actions';
const usersCacheKey = 'faislabadi-pos-users-cache';
const bootstrapCacheKey = 'faislabadi-pos-bootstrap-cache';
const printerConfigKey = 'faislabadi-pos-printer';
const money = value => `Rs ${Math.round(Number(value || 0)).toLocaleString('en-PK')}`;
// A per-unit rate can land well under one rupee once a kg price is shown per gram (Rs 100/kg is
// Rs 0.10/g), so bill and receipt lines show up to two decimals instead of rounding to whole rupees.
const moneyRate = value => `Rs ${(Math.round(Number(value || 0) * 100) / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
const UNITS = [
  { value: 'kg', urdu: 'Ú©Ù„Ùˆ', en: 'KG' },
  { value: 'gram', urdu: 'Ú¯Ø±Ø§Ù…', en: 'Gram' },
  { value: 'litre', urdu: 'Ù„ÛŒÙ¹Ø±', en: 'Litre' },
  { value: 'pcs', urdu: 'Ø¹Ø¯Ø¯', en: 'Adad' },
  { value: 'pack', urdu: 'Ù¾ÛŒÚ©', en: 'Pack' },
  { value: 'box', urdu: 'Ø¨Ø§Ú©Ø³', en: 'Box' },
  { value: 'dozen', urdu: 'Ø¯Ø±Ø¬Ù†', en: 'Dozen' },
  { value: 'meter', urdu: 'Ù…ÛŒÙ¹Ø±', en: 'Meter' },
  { value: 'boree', urdu: 'Ø¨ÙˆØ±ÛŒ', en: 'Boree' }
];
const unitLabel = unit => (UNITS.find(item => item.value === unit) || {}).urdu || unit || '';
const unitName = unit => (UNITS.find(item => item.value === unit) || {}).en || unit || '';
const isWeightUnit = unit => ['kg', 'gram', 'litre', 'boree'].includes(unit);
// Units a hand-written khata line may be written in. The counter often notes "3 pao chawal" or
// "pao daal", so a manual line keeps a free-text unit - these are only the common suggestions the
// input offers while it is typed. They never touch the stock unit tables, so a shop product's own
// unit dropdown is unchanged.
const MANUAL_UNIT_SUGGESTIONS = ['pao', ...UNITS.map(unit => unit.value)];

// How many base units one unit is worth, matching the server's table exactly. Stock lives in the
// product's own unit, so billing in grams on a kg product has to move the qty one way and the rate
// the other way - otherwise the line total silently changes when the UOM dropdown is used.
const UNIT_FACTORS = { kg: 1, gram: 0.001, litre: 1, meter: 1, pcs: 1, pack: 1, box: 1, dozen: 1, boree: 1 };
// Same grouping as the server. Only units of the same kind have a known conversion, so the UOM
// dropdown can hide units that would otherwise be silently treated as 1:1.
const UNIT_DIMENSIONS = { kg: 'weight', gram: 'weight', litre: 'volume', meter: 'length', pcs: 'count', pack: 'count', box: 'count', dozen: 'count', boree: 'count' };
// Relative size of each unit, matching the server. It only decides which way a custom "how many"
// number points: a box is bigger than a pack, a pack is bigger than a piece.
const UNIT_ORDER = { gram: 1, kg: 2, litre: 1, meter: 1, pcs: 1, dozen: 2, pack: 3, box: 4, boree: 5 };
const unitDimension = unit => {
  const key = String(unit == null ? '' : unit).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(UNIT_DIMENSIONS, key) ? UNIT_DIMENSIONS[key] : null;
};
const unitOrder = unit => {
  const key = String(unit == null ? '' : unit).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(UNIT_ORDER, key) ? UNIT_ORDER[key] : null;
};
// True when `unit` is the bigger of the two. Unknown units read as smaller, keeping the old
// "qty is base units per unit" meaning for anything outside the shared list.
const unitIsBigger = (unit, other) => {
  const a = unitOrder(unit);
  const b = unitOrder(other);
  if (a == null || b == null) return false;
  return a > b;
};
// Units the cashier may pick for something kept in `baseUnit`. A line with no product unit (manual
// entry) can use any unit. A product that declares its own units offers exactly those alongside its
// base unit, so the dropdown never offers a pack whose contents the product has not stated.
const unitsForBase = (baseUnit, product) => {
  const own = ((product && Array.isArray(product.uom)) ? product.uom : [])
    .filter(row => row && String(row.unit || '').trim() && Number(row.qty) > 0)
    .map(row => String(row.unit).trim())
    .filter(unit => unit !== baseUnit);
  if (own.length) {
    return UNITS.filter(unit => unit.value === baseUnit || own.includes(unit.value))
      .concat(own.filter(unit => !UNITS.some(known => known.value === unit)).map(unit => ({ value: unit, urdu: unit, en: unit })));
  }
  const dimension = unitDimension(baseUnit);
  if (!dimension) return UNITS;
  const allowed = UNITS.filter(unit => unitDimension(unit.value) === dimension);
  // A product in an odd unit must still be able to keep its own unit in the list.
  return allowed.some(unit => unit.value === baseUnit) ? allowed : UNITS;
};
// A product can declare its own units of measure: `{ unit: 'pack', qty: 12 }` means 12 of the
// smaller unit make one pack. On a piece-based product that is 1 pack = 12 pcs at 12x the piece
// rate; on a box-based product the same 12 reads as 1 box = 12 packs at a twelfth of the box rate.
// The bigger unit decides which way the number points. A product with no list of its own falls back
// to the shared table above, so nothing already in the shop changes.
const productUom = (product, unit) => {
  const list = (product && Array.isArray(product.uom)) ? product.uom : [];
  const key = String(unit == null ? '' : unit).trim().toLowerCase();
  const row = list.find(item => item && String(item.unit == null ? '' : item.unit).trim().toLowerCase() === key);
  const qty = row ? Number(row.qty) : 0;
  return row && qty > 0 ? row : null;
};
// Names the unit and what one of it holds, so a rate is never read as a price for the wrong thing:
// "Rs 240 / pack (12)" says the 240 is for a whole pack of 12, not for one biscuit. Kept at module
// scope because the POS, the search list and the products table all show it.
const rateBasisLabel = (item, product) => {
  const unit = (item && item.unit) || '';
  const own = productUom(product, unit);
  if (!own) return unitLabel(unit);
  const baseUnit = (product && product.unit) || '';
  // Only a unit bigger than the base can be described as "holds N of the base". A smaller unit would
  // read backwards, so it is just named.
  if (unitIsBigger(unit, baseUnit)) {
    const size = Number(own.qty);
    return size > 1 ? `${unitLabel(unit)} (${size} ${unitLabel(baseUnit)})` : unitLabel(unit);
  }
  return unitLabel(unit);
};
// What one `unit` holds, in the product's own base unit. The product's own declaration wins over the
// shared table, because only the product knows how many of its items make up a pack.
const unitToBase = (unit, baseUnit, product) => {
  const own = productUom(product, unit);
  if (own) {
    // The stored number is the plain gap between the units, not its direction: 6 means 1 pack = 6
    // pcs when a piece is the base, but 1 box = 6 packs when a box is. The bigger unit decides, so a
    // pack under a box becomes 1/6 of a box and its rate stays below the box rate.
    return unitIsBigger(unit, baseUnit) ? Number(own.qty) : 1 / Number(own.qty);
  }
  const from = UNIT_FACTORS[String(unit == null ? '' : unit).trim().toLowerCase()];
  const to = UNIT_FACTORS[String(baseUnit == null ? '' : baseUnit).trim().toLowerCase()];
  if (!from || !to) return 1;
  return from / to;
};
// Rate per `unit`. One unit is `unitToBase(unit, baseUnit)` base units and the rate scales the
// same way the quantity does, so Rs 100/kg becomes Rs 0.1/gram. Kept at six decimals so a cheap
// per-gram rate such as Rs 0.006 is not rounded away.
const rateForUnit = (baseRate, unit, baseUnit, product) => {
  const own = productUom(product, unit);
  if (own && Number(own.price) > 0) return Math.round(Number(own.price) * 1e6) / 1e6;
  return Math.round((Number(baseRate) || 0) * unitToBase(unit, baseUnit, product) * 1e6) / 1e6;
};
// The same conversion in reverse: a rate typed in `unit` lifted back to the product's base unit.
const rateToBase = (rate, unit, baseUnit, product) => {
  const factor = unitToBase(unit, baseUnit, product);
  return Math.round((Number(rate) || 0) / (factor || 1) * 1e6) / 1e6;
};
const pad2 = n => String(n).padStart(2, '0');
const initialsOf = name => String(name || '?').trim().split(/\s+/).map(word => word[0] || '').join('').slice(0, 2).toUpperCase();
const customerProductsList = customer => {
  const list = (customer && customer.products) || [];
  if (Array.isArray(list) && list.length) return list;
  return customer && customer.profileProduct ? [customer.profileProduct] : [];
};
const productQtyLabel = product => {
  const qty = Number((product && product.qty) || 1);
  const unit = product && typeof product.unit === 'string' ? product.unit.trim() : '';
  if (qty === 1 && !unit) return '';
  return ` Ã—${qty}${unit ? ' ' + unitLabel(unit) : ''}`;
};
const toDateInputValue = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const toTimeInputValue = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const LANG_KEY = 'faislabadi-pos-lang';
let LANG = 'en';
try { LANG = localStorage.getItem(LANG_KEY) === 'ur' ? 'ur' : 'en'; } catch (_) {}
const STRINGS = {
  en: {
    nav_dashboard: 'Dashboard', nav_pos: 'Point of Sale', nav_products: 'Products', nav_warehouse: 'Warehouse', nav_inventory: 'Inventory',
    nav_purchases: 'Purchases', nav_customers: 'Customers and Udhar', nav_returns: 'Product Returns',
    nav_reports: 'Reports', nav_users: 'Users and Audit', nav_settings: 'Settings and Backups',
    secureLogin: 'SECURE LOGIN', signInToPos: 'Sign in to POS', emailOrPhone: 'Email or phone', password: 'Password',
    signIn: 'Sign in', offlineModeNotice: 'Offline mode - using cached data',
    loginNoServer: 'Cannot reach the POS server from this device. Check that you are on the same Wi-Fi as the shop computer (or use the website address), then try again. First-time login needs internet.',
    liveStoreOverview: 'LIVE STORE OVERVIEW', dashSubtitle: 'Sales, stock, credit and low-stock alerts from persisted data.', newSale: 'New sale',
    netSalesToday: 'Sales today', invoicesCount: 'invoices', grossProfit: 'Gross profit', grossProfitNote: 'After product cost and discounts',
    creditSales: 'Credit sales', creditSalesNote: 'Added to Udhar balances', lowStockItems: 'Low stock items', lowStockNote: 'At or below reorder level',
    recentInvoices: 'Recent invoices', latestSales: 'Latest persisted sales', lowStockAlert: 'Low stock alert', needsRestock: 'Products needing replenishment',
    remainingReorder: 'remaining, reorder at', noLowStock: 'No low stock items.',
    thInvoice: 'Invoice', thCustomer: 'Customer', thPayment: 'Payment', thDate: 'Date', thTotal: 'Total', thStatus: 'Status',
    walkIn: 'Walk-in Customer', voided: 'Voided', posted: 'Posted', noSalesYet: 'No sales recorded yet.',
    counterOnline: 'COUNTER ONLINE', counterOffline: 'COUNTER OFFLINE', synced: 'Synced', queued: 'queued', revertBill: 'Revert / Return bill',
    searchPlaceholder: 'Scan barcode or search product name', looseItem: 'Loose item', productName: 'Product name',
    ratePer: 'Rate per', weightQty: 'Weight/Qty', add: 'Add', qtyAdd: 'Qty', available: 'available', currentInvoice: 'CURRENT INVOICE', cart: 'Cart',
    cash: 'Cash', card: 'Card', credit: 'Credit', cartEmpty: 'Cart is empty', scanOrSelect: 'Scan or select a product.',
    discount: 'Discount', taxWord: 'Tax', subtotal: 'Subtotal', customerPaysNow: 'Customer pays now', udharRemaining: 'Udhar (remaining)',
    fullyPaid: 'Fully paid', total: 'Total', paidNowFull: 'Paid now', full: 'Full', none: 'None',
    selectCustomerForUdhar: 'Select a customer for udhar', chargePayment: 'Charge payment', saveSaleUdhar: 'Save sale - Udhar',
    offlineQueuedBadge: 'queued', management: 'MANAGEMENT',
    hName: 'Name', hPhone: 'Phone', hCnic: 'CNIC', hCustomerCode: 'Fixed ID', hTotalCredit: 'Total Credit', hTotalPaid: 'Total Paid', hBalance: 'Balance', creditLimitLabel: 'Credit Limit',
    hActions: 'Actions', hProduct: 'Product', hSku: 'SKU', hCategory: 'Category', hStock: 'Stock', hCost: 'Cost', hProfit: 'Profit', hPrice: 'Price',
    hPaymentDate: 'Payment Date', hPaymentTime: 'Payment Time', editLabel: 'Edit', saveLabel: 'Save', cancelLabel: 'Cancel',
    khata: 'Khata', payUdhar: 'Pay Udhar', clearShort: 'Clear', udharBadge: 'Udhar', clearBadge: 'Clear', activeBadge: 'Active', inactiveBadge: 'Inactive', lowBadge: 'Low',
    delete: 'Delete', saved: 'Saved.', addCustomer: 'Add customer', addProduct: 'Add product', addSupplier: 'Add supplier',
    phName: 'Name', phPhone: 'Phone', phCnicOptional: 'CNIC (optional)', phAddressOptional: 'Address (optional)', phCustomerCode: 'Fixed ID (optional)',
    phProductName: 'Product name', phCategory: 'Category', phCost: 'Purchase price (cost)', profitRs: 'Profit Rs', profitPercent: 'Profit %',
    phOwnerProfit: 'Owner profit', phSalePriceAuto: 'Sale price (auto)', phLowAlertAt: 'Low stock alert at', barcodeLabel: 'Barcode:',
    udharKhataEyebrow: 'UDHAR KHATA', cnicLabel: 'CNIC:', totalCreditPurchases: 'Lifetime credit purchases', totalPaidLabel: 'Lifetime paid', currentOutstandingLabel: 'Current outstanding udhar', lifetimeTotalsNote: 'Lifetime totals stay after a settlement; current outstanding is what is still owed today.',
    remaining: 'Remaining', payUdharMax: 'Pay udhar - max', clearUdharBtn: 'Clear Udhar', loading: 'Loading...', noUdharHistory: 'No udhar history yet.',
    payFullAmount: 'Pay full amount', udharNeedsManager: 'Only Admin or Manager can receive or clear udhar. Ask them to record this payment.',
    addLabel: 'Add',     addNewUdhaar: 'Add New Udhaar', udhaarAmount: 'Amount', udhaarNote: 'Description / Note',
    udhaarReference: 'Reference (optional)', udhaarSaved: 'New udhaar added to the khata.', previousBalance: 'Previous balance', newPurchaseLabel: 'New purchase', finalOutstandingLabel: 'Final outstanding',
    newBalance: 'New balance', oldBalance: 'Old Balance', remainingUdhar: 'Remaining Udhar', newUdharAmount: 'New Udhar Amount', udhaarEntry: 'Udhaar', prevBillLabel: 'Previous bill', dateTimeLabel: 'Date / Time', clearStatus: 'CLEAR',
    creditSaleEntry: 'Credit sale', paymentReceived: 'Payment received', close: 'Close',
    addNewUdhar: 'Add New Udhaar', closeAddUdhar: 'Close', saveUdharBtn: 'Save Udhaar',
    udharAmountPh: 'Udhar amount (Rs)', udharNotePh: 'What was taken / note',
    udharReferencePh: 'Reference (optional)', udharDateTitle: 'Udhar date', udharTimeTitle: 'Udhar time',
    udharEntryLabel: 'New udhar', refPrefix: 'Ref',
    allMonths: 'All months', reverseBill: 'Reverse bill', reversePayment: 'Reverse payment', balanceForCustomer: 'Balance:',
    fromDateLabel: 'From date', toDateLabel: 'To date', fromTimeLabel: 'From time', toTimeLabel: 'To time',
    clearFiltersBtn: 'Clear filters', noEntriesMatch: 'No entries match these filters.',
    saleReturnsEyebrow: 'SALE RETURNS', returnsSubtitle: 'Search a bill by invoice number, then return selected products or the complete bill. Stock and udhar update automatically.',
    enterBillId: 'Enter Bill ID / Invoice No (e.g. FS-1049)', findInvoice: 'Find invoice', noInvoiceLoaded: 'No invoice loaded yet.',
    voidedBlocked: 'This invoice was cancelled/voided - returns are not allowed.', invoiceWord: 'Invoice', cashierLabel: 'Cashier:',
    customerLabel: 'Customer:', paymentLabel: 'Payment:', paidLabel: 'Paid', udharDueLabel: 'Udhar due', returnStatusLabel: 'Return status:',
    hPurchased: 'Purchased', hAlreadyReturned: 'Already returned', hCanStillReturn: 'Can still return', hReturnNow: 'Return now',
    fullyReturned: 'Fully returned', reasonOptional: 'Reason (optional)', returnSelected: 'Return selected products', returnComplete: 'Return complete bill',
    voidBill: 'Void / Reverse Bill', voidBillConfirm: 'Void this entire bill?', voidBillDetail: 'This will cancel the bill, restore all stock, and mark it as voided. This cannot be undone.',
    voidBillSuccess: 'Bill voided and stock restored.', alreadyVoided: 'This bill is already voided.',
    previousReturns: 'Previous returns on this invoice', administration: 'ADMINISTRATION', usersRolesAudit: 'Users, Roles and Audit',
    onlyAdminManages: 'Only Admin can manage user accounts.', userAccounts: 'User accounts', hRole: 'Role', hEmail: 'Email', hTime: 'Time',
    hUser: 'User', hAction: 'Action', hEntity: 'Entity', hDetails: 'Details', changeSuffix: '/ change', disable: 'Disable', enable: 'Enable',
    resetPassword: 'Reset password', addUser: 'Add user', phFullName: 'Full name', phEmailLogin: 'Email (login)', phPhoneLogin: 'Phone (login)',
    phPasswordMin8: 'Password (min 8, letters+numbers)', suppliersEyebrow: 'SUPPLIERS', receiveStock: 'Receive stock', phCostPerUnit: 'Cost per unit',
    purchaseDone: 'Purchase received and stock updated.', pnlEyebrow: 'PROFIT AND LOSS', reportDefinitions: 'Report definitions',
    reportDefinitionsNote: 'Revenue, discounts, tax, refunds, credit sales, and gross profit are calculated from persisted invoices and returns.',
    profitNote: 'Profit', refundsNote: 'Refunds',     securityEyebrow: 'SECURITY', storeSettings: 'STORE SETTINGS',
    createBackup: 'Create backup', changePasswordHeading: 'Change password', currentPassword: 'Current password', newPassword: 'New password',
    confirmNewPassword: 'Confirm new password', updatePassword: 'Update password', backupsHeading: 'Backups',
    backupsNote: 'Backups are append-only from the POS. Delete is not available. Restore creates a safety backup first.', restore: 'Restore',
    startFresh: 'Start Fresh (Reset)', startFreshNote: 'Deletes ALL sales, udhar khata, payments and customer records for a new beginning. Products, users and settings are kept unless you choose to remove products too. Create a backup first!',
    resetShopData: 'Reset shop data', online: 'Online', offline: 'Offline', refresh: 'Refresh', logout: 'Logout',
    printerSettings: 'PRINTER & SCANNER', autoPrint: 'Auto-print after sale', autoPrintNote: 'Automatically print receipt after every sale',
    paperSize: 'Paper size', paper58: '58mm (small)', paper80: '80mm (standard)', paperA4: 'A4 / Letter',
    scanMode: 'Scanner mode', scanModeNote: 'Barcode scanner connects as keyboard - scan into the POS search box', scanModeAlways: 'Scanner is always ready', scanModeManual: 'Press F3 to focus scanner input',
    cloudSynced: 'Cloud synced', cloudPending: 'Cloud pending', cloudConnecting: 'Cloud connecting', waitingFirstSync: 'Waiting for first cloud sync',
    cloudSyncedAt: 'Cloud synced', loadingData: 'Loading POS data...', offlineCached: 'Offline mode - showing cached data',
    offlineNoCache: 'Offline and no cached data. Connect to the internet first.', langSwitch: 'Ø§Ø±Ø¯Ùˆ',
    whEyebrow: 'WAREHOUSE MANAGEMENT', whAddItem: 'Add warehouse item', whTransfer: 'Transfer Stock', whTransferToProduct: 'To Product', whTransferToWarehouse: 'To Warehouse',
    whLocation: 'Location', whSupplier: 'Supplier', phWhName: 'Item name', phWhLocation: 'Bin / Location', phWhSupplier: 'Supplier (optional)',
    phTransferQty: 'Quantity', transferDone: 'Stock transferred successfully.', linkedProduct: 'Linked Product', linkProduct: 'Link product', unlinkProduct: 'Unlink',
    searchProductsToLink: 'Search product by name, SKU or category...', noProductFound: 'No product found.',
    productLabel: 'Product', addProductManually: '+ Add Product Manually', searchProducts: 'Search products...',
    noMatchingProducts: 'No matching products.', clearProduct: 'Remove product',
    productPickHint: 'Only saved on this customer - it does not create a new product in the Products tab.',
    voucherNo: 'Voucher No', pendingInvoice: 'Pending - assigned on save', dateLabel: 'Date', paymentTerms: 'Payment Terms',
    referenceLabel: 'Reference', customerLabelShort: 'Customer', selectCustomerPh: 'Search customer by name or phone...',
    addNewCustomer: 'Add new customer', addCustomerHelp: 'Tap to create and use straight away',
    customerNamePh: 'Customer name', phoneLabel: 'Phone', optionalWord: 'optional',
    walkInNameLabel: 'Name on this bill (optional)', walkInNamePh: 'e.g. Ahmed Khan',
    quickAddNote: 'Name and phone only. CNIC, address and credit limit can be added later from the Customers page.',
    saveAndUse: 'Save & Use', savingWord: 'Saving...',
    scanCamera: 'Scan with camera', amountReceived: 'Amount received', changeLabel: 'Change',
    balanceChangeLabel: 'Balance / Change', additionalDiscount: 'Additional Discount', totalQtyLabel: 'Total Qty',
    totalPacksLabel: 'Total Packs', grandTotalLabel: 'Grand Total', saveDraft: 'Save Draft', draftsLabel: 'Drafts',
    printInvoice: 'Print Invoice', completeSale: 'Complete Sale', completeAndPrint: 'Complete & Print',
    cancelSale: 'Cancel', cameraScanTitle: 'Scan barcode with camera', cameraUnsupported: 'Camera barcode scanning is not supported in this browser.',
    cameraDenied: 'Camera access was denied. Allow camera access and try again, or type the barcode below.',
    noCamera: 'No camera found on this device.',
    typeBarcodeLabel: 'Type or scan barcode', closeScan: 'Close', startScanning: 'Start camera', stopScanning: 'Stop camera',
    partialPayment: 'Partial', udhaarPayment: 'Credit / Udhaar', deliveryInfo: 'Additional / Delivery Information',
    deliveryInfoNote: 'Optional - shown on the printed invoice', deliverTo: 'Deliver To', deliverAddress: 'Deliver Address',
    clearDelivery: 'Clear Delivery',
    extraCharge: 'Additional Charge', extraChargeNote: 'Optional - a named charge added to the total, the bill and the khata',
    chargeItemPh: 'Item / charge name', chargeTotalLabel: 'Charge total', clearCharge: 'Clear charge',
    transport: 'Transport', trNo: 'TR #', noCases: 'No. of Cases', freightCharges: 'Freight Charges',
    deliveryDate: 'Delivery Date', orderTaker: 'Order Taker', salesPerson: 'Sales Person', packedBy: 'Packed By',
    preparedBy: 'Prepared By', checkedBy: 'Checked By', locationLabel: 'Location', removeLabel: 'Remove',
    amountWord: 'Amount', quantityWord: 'Quantity', qtyShort: 'Qty', unitLabelWord: 'UOM', rateLabel: 'Rate',
    totalWord: 'Total', draftSavedMsg: 'Draft saved.', draftDeletedMsg: 'Draft deleted.', draftLoadedMsg: 'Draft loaded.',
    billWord: 'bills', whatsappBill: 'WhatsApp Bill', noWhatsapp: 'No WhatsApp number',
    unavailable: 'Unavailable', notSavedPreview: 'PREVIEW - NOT SAVED', loadingDrafts: 'Load', openDrafts: 'Open draft',
    saveDraftFirst: 'Save a draft first', noDrafts: 'No drafts saved yet.', createdBy2: 'By', itemsShort: 'items',
    newSaleConfirm: 'Start a new sale? Current bill will be cleared.', cancelSaleConfirm: 'Cancel current bill? Items will be cleared.',
    printPreviewNote: 'The bill below is a preview. Complete the sale to assign an invoice number.',
    refreshHint: 'Press F2 to complete, F3 to scan, F4 to print',
    cameraNote: 'Position the barcode inside the frame', deleteDraftConfirm: 'Delete this draft?',
    balanceForCustomer: 'Udhar balance', discountOn: 'Discount', walkInCustomer: 'Walk-in',
    completeSaleBlockedCart: 'Add at least one item before completing the sale.',
    cashNeedsFull: 'Amount received is less than the total. Enter the full amount or switch to Partial/Credit.',
    partialNeedsCustomer: 'Select a registered customer before leaving a balance as udhar.',
    quantityTooHigh: 'Only {stock} {unit} of {name} available in stock',
    todayLabel: 'Today', saleCompleteMessage: 'Sale completed successfully.',
    reverseBillTitle: 'Reverse bill', reverseBillHelp: 'Return the whole bill, or reverse only some items from it. Stock and udhar update automatically.',
    reverseWholeBill: 'Reverse whole bill', reverseSelectedItems: 'Reverse selected items', reverseItems: 'Reverse items',
    canStillReturn: 'Can return', alreadyReversed: 'Already reversed', reverseNoItems: 'Select at least one item to reverse.',
    reverseDone: 'Bill reversed and stock updated.', openKhata: 'Open Khata', openKhataHelp: 'Date, time, amount and products of this customer', whatsappSendHelp: 'Send this bill on WhatsApp',
    printBill: 'Print bill', printBillHelp: 'Print the designed bill', billReversedBadge: 'Reversed',
    searchLowStock: 'Search low stock items...', loadMore: 'Load more', showingCount: 'Showing',
    addStock: 'Add stock', addStockTitle: 'Add stock', addStockQty: 'Quantity to add', addStockDone: 'Stock added and inventory updated.',
    setStockExact: 'Set exact stock', stockNow: 'Stock now', stockAfter: 'Stock after', inBoree: 'In boree', inCarton: 'In carton',
    totalProductsLabel: 'Total products', totalUdharLabel: 'Total udhar', udharCustomersLabel: 'Udhar customers', todayBillsLabel: 'Bills today',
    todayCreditNote: 'Billed today, still to be collected', netSalesNote: 'Cash and card only', cashCollectedLabel: 'Cash/card collected',
    whKgPerBoree: 'Kg per boree', whPcsPerCarton: 'Pcs per carton', whBores: 'Bores', whAddToProduct: 'Add to product',
    whConvertNote: 'Add bores from the warehouse - it comes off the warehouse and goes into product + inventory.',
    whNoLink: 'Link a product first', kgPerBoreePh: 'Kg in 1 boree', pcsPerCartonPh: 'Pcs in 1 carton',
    kgPerBoreeLabel: 'Kg per boree', pcsPerCartonLabel: 'Pcs per carton', packSpec: 'Pack size',
    uomTitle: 'Sell in other units', uomUnit: 'Unit', uomQty: 'How many in 1', uomQtyPh: 'e.g. 6',
    uomPrice: 'Price for this unit', uomPricePh: 'empty = auto', uomAdd: '+ Add unit',
    uomNote: 'Leave the price empty to work it out from the base price. The number says how many of the smaller unit make one of the bigger unit, e.g. 1 box = 6 packs or 1 pack = 6 pcs.',
    stockAddedMsg: 'Stock added to product and inventory.', noUdharYet: 'No udhar yet.',
    showUdharFirst: 'Udhar customers', selectCustomerToBill: 'Select a customer to make a bill',
    allBills: 'All bills', recentBillsOnly: 'Recent', searchBills: 'Search invoice or customer...'
  },
  ur: {
    nav_dashboard: 'ÚˆÛŒØ´ Ø¨ÙˆØ±Úˆ', nav_pos: 'Ù†Ø¦ÛŒ ÙØ±ÙˆØ®Øª', nav_products: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³', nav_warehouse: 'Ú¯ÙˆØ¯Ø§Ù…', nav_inventory: 'Ø§Ø³Ù¹Ø§Ú©',
    nav_purchases: 'Ø®Ø±ÛŒØ¯Ø§Ø±ÛŒ', nav_customers: 'Ú¯Ø§ÛÚ© Ø§ÙˆØ± Ø§ÙØ¯Ú¾Ø§Ø±', nav_returns: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ ÙˆØ§Ù¾Ø³ÛŒ',
    nav_reports: 'Ø±Ù¾ÙˆØ±Ù¹Ø³', nav_users: 'ÛŒÙˆØ²Ø±Ø² Ø§ÙˆØ± Ø¢ÚˆÙ¹', nav_settings: 'Ø³ÛŒÙ¹Ù†Ú¯Ø² Ø§ÙˆØ± Ø¨ÛŒÚ© Ø§Ù¾',
    secureLogin: 'Ù…Ø­ÙÙˆØ¸ Ù„Ø§Ú¯ Ø§Ù†', signInToPos: 'Ù¾ÛŒ Ø§Ùˆ Ø§ÛŒØ³ Ù…ÛŒÚº Ø³Ø§Ø¦Ù† Ú©Ø±ÛŒÚº', emailOrPhone: 'Ø§ÛŒ Ù…ÛŒÙ„ ÛŒØ§ Ù…ÙˆØ¨Ø§Ø¦Ù„ Ù†Ù…Ø¨Ø±', password: 'Ù¾Ø§Ø³ ÙˆØ±Úˆ',
    signIn: 'Ø³Ø§Ø¦Ù† Ø§Ù†', offlineModeNotice: 'Ø¢Ù Ù„Ø§Ø¦Ù† Ù…ÙˆÚˆ - Ù…Ø­ÙÙˆØ¸ Ø´Ø¯Û Ù¾Ø±Ø§Ù†Ø§ ÚˆÛŒÙ¹Ø§',
    loginNoServer: 'Ø§Ø³ ÚˆÛŒÙˆØ§Ø¦Ø³ Ø³Û’ Ù¾ÛŒ Ø§Ùˆ Ø§ÛŒØ³ Ø³Ø±ÙˆØ± ØªÚ© Ø±Ø³Ø§Ø¦ÛŒ Ù†ÛÛŒÚº Ù…Ù„ Ø±ÛÛŒÛ” Ú†ÛŒÚ© Ú©Ø±ÛŒÚº Ú©Û Ø¢Ù¾ Ø¯Ú©Ø§Ù† Ú©Û’ Ú©Ù…Ù¾ÛŒÙˆÙ¹Ø± ÙˆØ§Ù„Û’ ÙˆØ§Ø¦ÛŒ ÙØ§Ø¦ÛŒ Ù¾Ø± ÛÛŒÚº (ÛŒØ§ ÙˆÛŒØ¨ Ø³Ø§Ø¦Ù¹ Ú©Ø§ Ù¾ØªÛ Ø§Ø³ØªØ¹Ù…Ø§Ù„ Ú©Ø±ÛŒÚº) Ù¾Ú¾Ø± Ø¯ÙˆØ¨Ø§Ø±Û Ú©ÙˆØ´Ø´ Ú©Ø±ÛŒÚºÛ” Ù¾ÛÙ„ÛŒ Ø¨Ø§Ø± Ù„Ø§Ú¯ Ø§Ù† Ú©Û’ Ù„ÛŒÛ’ Ø§Ù†Ù¹Ø±Ù†ÛŒÙ¹ Ø¶Ø±ÙˆØ±ÛŒ ÛÛ’Û”',
    liveStoreOverview: 'Ù„Ø§Ø¦ÛŒÙˆ Ø§Ø³Ù¹ÙˆØ±', dashSubtitle: 'ÙØ±ÙˆØ®ØªØŒ Ø§Ø³Ù¹Ø§Ú©ØŒ Ø§ÙØ¯Ú¾Ø§Ø± Ø§ÙˆØ± Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ú©ÛŒ Ø§Ø·Ù„Ø§Ø¹Ø§ØªÛ”', newSale: 'Ù†Ø¦ÛŒ Ø³ÛŒÙ„',
    netSalesToday: 'Ø¢Ø¬ Ú©ÛŒ Ú©Ù„ ÙØ±ÙˆØ®Øª', invoicesCount: 'Ø¨Ù„', grossProfit: 'Ú©Ù„ Ù…Ù†Ø§ÙØ¹', grossProfitNote: 'Ù„Ø§Ú¯Øª Ø§ÙˆØ± Ø±Ø¹Ø§ÛŒØª Ú©Û’ Ø¨Ø¹Ø¯',
    creditSales: 'Ø§ÙØ¯Ú¾Ø§Ø± ÙØ±ÙˆØ®Øª', creditSalesNote: 'Ú¯Ø§ÛÚ©ÙˆÚº Ú©Û’ Ø§ÙØ¯Ú¾Ø§Ø± Ù…ÛŒÚº Ø´Ø§Ù…Ù„', lowStockItems: 'Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ø§Ø´ÛŒØ§Ø¡', lowStockNote: 'Ø¯ÙˆØ¨Ø§Ø±Û Ø¢Ø±ÚˆØ± Ú©ÛŒ Ø³Ø·Ø­ Ù¾Ø± ÛŒØ§ Ø§Ø³ Ø³Û’ Ú©Ù…',
    recentInvoices: 'Ø­Ø§Ù„ÛŒÛ Ø¨Ù„', latestSales: 'ØªØ§Ø²Û ØªØ±ÛŒÙ† ÙØ±ÙˆØ®Øª', lowStockAlert: 'Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ø§Ù„Ø±Ù¹', needsRestock: 'Ø¬Ùˆ Ø§Ø´ÛŒØ§Ø¡ Ø¯ÙˆØ¨Ø§Ø±Û Ù…Ù†Ú¯ÙˆØ§Ù†ÛŒ ÛÛŒÚº',
    remainingReorder: 'Ø¨Ø§Ù‚ÛŒØŒ Ø¯ÙˆØ¨Ø§Ø±Û Ø¢Ø±ÚˆØ± Ù¾Ø±', noLowStock: 'Ú©ÙˆØ¦ÛŒ Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ú†ÛŒØ² Ù†ÛÛŒÚºÛ”',
    thInvoice: 'Ø¨Ù„ Ù†Ù…Ø¨Ø±', thCustomer: 'Ú¯Ø§ÛÚ©', thPayment: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ', thDate: 'ØªØ§Ø±ÛŒØ®', thTotal: 'Ú©Ù„', thStatus: 'Ø­Ø§Ù„Øª',
    walkIn: 'Ø¹Ù…ÙˆÙ…ÛŒ Ú¯Ø§ÛÚ©', voided: 'Ù…Ù†Ø³ÙˆØ®', posted: 'Ø¯Ø±Ø¬', noSalesYet: 'Ø§Ø¨Ú¾ÛŒ Ú©ÙˆØ¦ÛŒ ÙØ±ÙˆØ®Øª Ù†ÛÛŒÚº ÛÙˆØ¦ÛŒÛ”',
    counterOnline: 'Ú©Ø§Ø¤Ù†Ù¹Ø± Ø¢Ù† Ù„Ø§Ø¦Ù†', counterOffline: 'Ú©Ø§Ø¤Ù†Ù¹Ø± Ø¢Ù Ù„Ø§Ø¦Ù†', synced: 'Ø³Ù†Ú©', queued: 'Ø²ÛŒØ±Ù Ø§Ù†ØªØ¸Ø§Ø±', revertBill: 'Ø¨Ù„ ÙˆØ§Ù¾Ø³ÛŒ / Ø±ÛŒÙ¹Ø±Ù†',
    searchPlaceholder: 'Ø¨Ø§Ø±Ú©ÙˆÚˆ Ø§Ø³Ú©ÛŒÙ† Ú©Ø±ÛŒÚº ÛŒØ§ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ø§ Ù†Ø§Ù… Ù„Ú©Ú¾ÛŒÚº', looseItem: 'Loose item', productName: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ø§ Ù†Ø§Ù…',
    ratePer: 'Ø±ÛŒÙ¹ ÙÛŒ', weightQty: 'ÙˆØ²Ù†/ØªØ¹Ø¯Ø§Ø¯', add: 'Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', qtyAdd: 'ØªØ¹Ø¯Ø§Ø¯', available: 'Ù…ÙˆØ¬ÙˆØ¯', currentInvoice: 'Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù„', cart: 'Ú©Ø§Ø±Ù¹',
    cash: 'Ù†Ù‚Ø¯', card: 'Ú©Ø§Ø±Úˆ', credit: 'Ø§ÙØ¯Ú¾Ø§Ø±', cartEmpty: 'Ú©Ø§Ø±Ù¹ Ø®Ø§Ù„ÛŒ ÛÛ’', scanOrSelect: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ø§Ø³Ú©ÛŒÙ† Ú©Ø±ÛŒÚº ÛŒØ§ Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚºÛ”',
    discount: 'Ø±Ø¹Ø§ÛŒØª', taxWord: 'Ù¹ÛŒÚ©Ø³', subtotal: 'Ø°ÛŒÙ„ÛŒ Ú©Ù„', customerPaysNow: 'Ú¯Ø§ÛÚ© Ø§Ø¨ Ø¯Û’ Ø±ÛØ§ ÛÛ’', udharRemaining: 'Ø§ÙØ¯Ú¾Ø§Ø± (Ø¨Ø§Ù‚ÛŒ)',
    fullyPaid: 'Ù…Ú©Ù…Ù„ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ', total: 'Ù¹ÙˆÙ¹Ù„', paidNowFull: 'Ø§Ø¨Ú¾ÛŒ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ', full: 'Ù¾ÙˆØ±Ø§', none: 'Ú©Ú†Ú¾ Ù†ÛÛŒÚº',
    selectCustomerForUdhar: 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©Û’ Ù„ÛŒÛ’ Ú¯Ø§ÛÚ© Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚº', chargePayment: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ ÙˆØµÙˆÙ„ Ú©Ø±ÛŒÚº', saveSaleUdhar: 'Ø³ÛŒÙ„ Ù…Ø­ÙÙˆØ¸ Ú©Ø±ÛŒÚº - Ø§ÙØ¯Ú¾Ø§Ø±',
    offlineQueuedBadge: 'Ø²ÛŒØ±Ù Ø§Ù†ØªØ¸Ø§Ø±', management: 'Ø§Ù†ØªØ¸Ø§Ù…ÛŒÛ',
    hName: 'Ù†Ø§Ù…', hPhone: 'Ù…ÙˆØ¨Ø§Ø¦Ù„', hCnic: 'Ø´Ù†Ø§Ø®ØªÛŒ Ù†Ù…Ø¨Ø±', hCustomerCode: 'Ù…Ø³ØªÙ‚Ù„ Ø¢Ø¦ÛŒ ÚˆÛŒ', hTotalCredit: 'Ú©Ù„ Ø§ÙØ¯Ú¾Ø§Ø±', hTotalPaid: 'Ú©Ù„ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ', hBalance: 'Ø¨Ù‚ÛŒÛ', creditLimitLabel: 'Ø§Ø¯Ú¾Ø§Ø± Ú©ÛŒ Ø­Ø¯',
    hActions: 'Ø§ÛŒÚ©Ø´Ù†', hProduct: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹', hSku: 'Ú©ÙˆÚˆ', hCategory: 'Ù‚Ø³Ù…', hStock: 'Ø§Ø³Ù¹Ø§Ú©', hCost: 'Ù„Ø§Ú¯Øª', hProfit: 'Ù…Ù†Ø§ÙØ¹', hPrice: 'Ù‚ÛŒÙ…Øª',
    hPaymentDate: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ú©ÛŒ ØªØ§Ø±ÛŒØ®', hPaymentTime: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ú©Ø§ ÙˆÙ‚Øª', editLabel: 'ØªØ±Ù…ÛŒÙ…', saveLabel: 'Ù…Ø­ÙÙˆØ¸', cancelLabel: 'Ù…Ù†Ø³ÙˆØ®',
    khata: 'Ú©Ú¾Ø§ØªÛ', payUdhar: 'Ø§ÙØ¯Ú¾Ø§Ø± ÙˆØµÙˆÙ„', clearShort: 'Ú©Ù„ÛŒØ±', udharBadge: 'Ø§ÙØ¯Ú¾Ø§Ø±', clearBadge: 'ØµØ§Ù', activeBadge: 'ÙØ¹Ø§Ù„', inactiveBadge: 'Ø¨Ù†Ø¯', lowBadge: 'Ú©Ù…',
    delete: 'ÚˆÛŒÙ„ÛŒÙ¹', saved: 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”', addCustomer: 'Ú¯Ø§ÛÚ© Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addProduct: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addSupplier: 'Ø³Ù¾Ù„Ø§Ø¦Ø± Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº',
    phName: 'Ù†Ø§Ù…', phPhone: 'Ù…ÙˆØ¨Ø§Ø¦Ù„', phCnicOptional: 'Ø´Ù†Ø§Ø®ØªÛŒ Ù†Ù…Ø¨Ø± (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', phAddressOptional: 'Ù¾ØªÛ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', phCustomerCode: 'Ù…Ø³ØªÙ‚Ù„ Ø´Ù†Ø§Ø®ØªÛŒ Ú©Ø§Ø±Úˆ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)',
    phProductName: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ø§ Ù†Ø§Ù…', phCategory: 'Ù‚Ø³Ù…', phCost: 'Ø®Ø±ÛŒØ¯ Ù‚ÛŒÙ…Øª (Ù„Ø§Ú¯Øª)', profitRs: 'Ù…Ù†Ø§ÙØ¹ Ø±ÙˆÙ¾Û’', profitPercent: 'Ù…Ù†Ø§ÙØ¹ ÙÛŒØµØ¯',
    phOwnerProfit: 'Ù…Ø§Ù„Ú©Ø§Ù†Û Ù…Ù†Ø§ÙØ¹', phSalePriceAuto: 'ÙØ±ÙˆØ®Øª Ù‚ÛŒÙ…Øª (Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯)', phLowAlertAt: 'Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ø§Ù„Ø±Ù¹ Ù¾Ø±', barcodeLabel: 'Ø¨Ø§Ø±Ú©ÙˆÚˆ:',
    udharKhataEyebrow: 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛ', cnicLabel: 'Ø´Ù†Ø§Ø®ØªÛŒ Ú©Ø§Ø±Úˆ:', totalCreditPurchases: 'Ú©Ù„ Ø§ÙØ¯Ú¾Ø§Ø± Ø®Ø±ÛŒØ¯Ø§Ø±ÛŒ (Ø§Ø¨ ØªÚ©)', totalPaidLabel: 'Ú©Ù„ Ø§Ø¯Ø§ Ø´Ø¯Û (Ø§Ø¨ ØªÚ©)', currentOutstandingLabel: 'Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù‚Ø§ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±', lifetimeTotalsNote: 'Ú©Ù„ (Ø§Ø¨ ØªÚ©) Ú©Û’ Ø§Ø¹Ø¯Ø§Ø¯ ØªØµÙÛŒÛ’ Ú©Û’ Ø¨Ø¹Ø¯ Ø¨Ú¾ÛŒ Ø±ÛØªÛ’ ÛÛŒÚºØ› Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù‚Ø§ÛŒØ§ Ø¢Ø¬ ÙˆØ§Ø¬Ø¨ Ø§Ù„Ø§Ø¯Ø§ Ø±Ù‚Ù… ÛÛ’Û”',
    remaining: 'Ø¨Ø§Ù‚ÛŒ', payUdharMax: 'Ø§ÙØ¯Ú¾Ø§Ø± ÙˆØµÙˆÙ„ Ú©Ø±ÛŒÚº - Ø²ÛŒØ§Ø¯Û Ø³Û’ Ø²ÛŒØ§Ø¯Û', clearUdharBtn: 'Ù¾ÙˆØ±Ø§ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù„ÛŒØ± Ú©Ø±ÛŒÚº', loading: 'Ù„ÙˆÚˆ ÛÙˆ Ø±ÛØ§ ÛÛ’...', noUdharHistory: 'Ø§Ø¨Ú¾ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± Ú©ÛŒ ØªØ§Ø±ÛŒØ® Ù†ÛÛŒÚºÛ”',
    payFullAmount: 'Ù¾ÙˆØ±ÛŒ Ø±Ù‚Ù… Ø¯ÛŒÚº', udharNeedsManager: 'Ø§ÙØ¯Ú¾Ø§Ø± ÙˆØµÙˆÙ„ ÛŒØ§ Ú©Ù„ÛŒØ± ØµØ±Ù Ø§ÛŒÚˆÙ…Ù† ÛŒØ§ Ù…Ù†ÛŒØ¬Ø± Ú©Ø± Ø³Ú©ØªØ§ ÛÛ’Û” Ø§Ù† Ø³Û’ Ú©ÛÛŒÚº Ú©Û Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚºÛ”',
    addLabel: 'Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addNewUdhaar: 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚº', udhaarAmount: 'Ø±Ù‚Ù…', udhaarNote: 'ØªÙØµÛŒÙ„ / Ù†ÙˆÙ¹',
    udhaarReference: 'Ø­ÙˆØ§Ù„Û (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', udhaarSaved: 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛ’ Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆ Ú¯ÛŒØ§Û”', previousBalance: 'Ù¾Ú†Ú¾Ù„Ø§ Ø¨ÛŒÙ„Ù†Ø³', newPurchaseLabel: 'Ù†Ø¦ÛŒ Ø®Ø±ÛŒØ¯Ø§Ø±ÛŒ', finalOutstandingLabel: 'Ø¢Ø®Ø±ÛŒ Ø¨Ù‚Ø§ÛŒØ§',
    newBalance: 'Ù†ÛŒØ§ Ø¨ÛŒÙ„Ù†Ø³', oldBalance: 'Ù¾Ø±Ø§Ù†Ø§ Ø¨ÛŒÙ„Ù†Ø³', remainingUdhar: 'Ø¨Ù‚Ø§ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±', newUdharAmount: 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±', udhaarEntry: 'Ø§ÙØ¯Ú¾Ø§Ø±', prevBillLabel: 'Ù¾Ú†Ú¾Ù„Ø§ Ø¨Ù„', dateTimeLabel: 'ØªØ§Ø±ÛŒØ® / ÙˆÙ‚Øª', clearStatus: 'Ú©Ù„ÛŒØ±',
    creditSaleEntry: 'Ø§ÙØ¯Ú¾Ø§Ø± Ø³ÛŒÙ„', paymentReceived: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ù…ÙˆØµÙˆÙ„', close: 'Ø¨Ù†Ø¯ Ú©Ø±ÛŒÚº',
    addNewUdhar: 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚº', closeAddUdhar: 'Ø¨Ù†Ø¯ Ú©Ø±ÛŒÚº', saveUdharBtn: 'Ø§ÙØ¯Ú¾Ø§Ø± Ù…Ø­ÙÙˆØ¸ Ú©Ø±ÛŒÚº',
    udharAmountPh: 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©ÛŒ Ø±Ù‚Ù… (Ø±ÙˆÙ¾Û’)', udharNotePh: 'Ú©ÛŒØ§ Ù„ÛŒØ§ / ØªÙØµÛŒÙ„',
    udharReferencePh: 'Ø­ÙˆØ§Ù„Û (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', udharDateTitle: 'ØªØ§Ø±ÛŒØ®', udharTimeTitle: 'ÙˆÙ‚Øª',
    udharEntryLabel: 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±', refPrefix: 'Ø­ÙˆØ§Ù„Û',
    allMonths: 'ØªÙ…Ø§Ù… Ù…ÛÛŒÙ†Û’', reverseBill: 'Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ù„ÙˆÙ¹Ø§Ø¦ÛŒÚº', reversePayment: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ ÙˆØ§Ù¾Ø³', balanceForCustomer: 'Ø¨Ù‚ÛŒÛ:',
    fromDateLabel: 'ØªØ§Ø±ÛŒØ® Ø³Û’', toDateLabel: 'ØªØ§Ø±ÛŒØ® ØªÚ©', fromTimeLabel: 'ÙˆÙ‚Øª Ø³Û’', toTimeLabel: 'ÙˆÙ‚Øª ØªÚ©',
    clearFiltersBtn: 'ÙÙ„Ù¹Ø± ØµØ§Ù Ú©Ø±ÛŒÚº', noEntriesMatch: 'Ø§Ù† ÙÙ„Ù¹Ø±Ø² Ø³Û’ Ú©ÙˆØ¦ÛŒ Ø§Ù†Ø¯Ø±Ø§Ø¬ Ù†ÛÛŒÚº Ù…Ù„Ø§Û”',
    saleReturnsEyebrow: 'ÙØ±ÙˆØ®Øª ÙˆØ§Ù¾Ø³ÛŒ', returnsSubtitle: 'Ø¨Ù„ Ù†Ù…Ø¨Ø± Ø³Û’ Ø¨Ù„ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚºØŒ Ù¾Ú¾Ø± Ù…Ù†ØªØ®Ø¨ Ø§Ø´ÛŒØ§Ø¡ ÛŒØ§ Ù¾ÙˆØ±Ø§ Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚºÛ” Ø§Ø³Ù¹Ø§Ú© Ø§ÙˆØ± Ø§ÙØ¯Ú¾Ø§Ø± Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯ Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ø¬Ø§Ø¦ÛŒÚº Ú¯Û’Û”',
    enterBillId: 'Ø¨Ù„ Ø¢Ø¦ÛŒ ÚˆÛŒ / Ø§Ù†ÙˆØ§Ø¦Ø³ Ù†Ù…Ø¨Ø± Ù„Ú©Ú¾ÛŒÚº (Ù…Ø«Ù„Ø§Ù‹ FS-1049)', findInvoice: 'Ø¨Ù„ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº', noInvoiceLoaded: 'Ø§Ø¨Ú¾ÛŒ Ú©ÙˆØ¦ÛŒ Ø¨Ù„ Ú©Ú¾ÙˆÙ„Ø§ Ù†ÛÛŒÚº Ú¯ÛŒØ§Û”',
    voidedBlocked: 'ÛŒÛ Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® ÛÙˆ Ú†Ú©Ø§ ÛÛ’ - ÙˆØ§Ù¾Ø³ÛŒ Ù…Ù…Ú©Ù† Ù†ÛÛŒÚºÛ”', invoiceWord: 'Ø¨Ù„', cashierLabel: 'Ú©ÛŒØ´Ø¦Ø±:',
    customerLabel: 'Ú¯Ø§ÛÚ©:', paymentLabel: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ:', paidLabel: 'Ø§Ø¯Ø§ Ø´Ø¯Û', udharDueLabel: 'Ø§ÙØ¯Ú¾Ø§Ø± Ø¨Ø§Ù‚ÛŒ', returnStatusLabel: 'ÙˆØ§Ù¾Ø³ÛŒ Ú©ÛŒ Ø­Ø§Ù„Øª:',
    hPurchased: 'Ø®Ø±ÛŒØ¯Ø§', hAlreadyReturned: 'Ù¾ÛÙ„Û’ ÙˆØ§Ù¾Ø³', hCanStillReturn: 'Ø§Ø¨Ú¾ÛŒ ÙˆØ§Ù¾Ø³ ÛÙˆ Ø³Ú©ØªØ§', hReturnNow: 'Ø§Ø¨Ú¾ÛŒ ÙˆØ§Ù¾Ø³',
    fullyReturned: 'Ù…Ú©Ù…Ù„ ÙˆØ§Ù¾Ø³', reasonOptional: 'ÙˆØ¬Û (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', returnSelected: 'Ù…Ù†ØªØ®Ø¨ Ø§Ø´ÛŒØ§Ø¡ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚº', returnComplete: 'Ù¾ÙˆØ±Ø§ Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚº',
    voidBill: 'Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® / ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚº', voidBillConfirm: 'ÛŒÛ Ù¾ÙˆØ±Ø§ Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® Ú©Ø±ÛŒÚºØŸ', voidBillDetail: 'Ø§Ø³ Ø³Û’ Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§ØŒ ØªÙ…Ø§Ù… Ø§Ø³Ù¹Ø§Ú© ÙˆØ§Ù¾Ø³ Ø¢Ø¦Û’ Ú¯Ø§ Ø§ÙˆØ± Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® Ù†Ø´Ø§Ù† Ù„Ú¯ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û” ÛŒÛ ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û”',
    voidBillSuccess: 'Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® Ø§ÙˆØ± Ø§Ø³Ù¹Ø§Ú© ÙˆØ§Ù¾Ø³ ÛÙˆ Ú¯ÛŒØ§Û”', alreadyVoided: 'ÛŒÛ Ø¨Ù„ Ù¾ÛÙ„Û’ Ù…Ù†Ø³ÙˆØ® ÛÙˆ Ú†Ú©Ø§ ÛÛ’Û”',
    previousReturns: 'Ø§Ø³ Ø¨Ù„ Ú©ÛŒ Ù¾Ú†Ú¾Ù„ÛŒ ÙˆØ§Ù¾Ø³ÛŒØ§Úº', administration: 'Ø§Ù†ØªØ¸Ø§Ù…', usersRolesAudit: 'ÛŒÙˆØ²Ø±Ø²ØŒ Ø±ÙˆÙ„Ø² Ø§ÙˆØ± Ø¢ÚˆÙ¹',
    onlyAdminManages: 'ØµØ±Ù Ø§ÛŒÚˆÙ…Ù† ÛŒÙˆØ²Ø± Ø§Ú©Ø§Ø¤Ù†Ù¹Ø³ Ø³Ù†Ø¨Ú¾Ø§Ù„ Ø³Ú©ØªØ§ ÛÛ’Û”', userAccounts: 'ÛŒÙˆØ²Ø± Ø§Ú©Ø§Ø¤Ù†Ù¹Ø³', hRole: 'Ø¹ÛØ¯Û', hEmail: 'Ø§ÛŒ Ù…ÛŒÙ„', hTime: 'ÙˆÙ‚Øª',
    hUser: 'ÛŒÙˆØ²Ø±', hAction: 'Ø¹Ù…Ù„', hEntity: 'Ú†ÛŒØ²', hDetails: 'ØªÙØµÛŒÙ„', changeSuffix: '/ ØªØ¨Ø¯ÛŒÙ„', disable: 'Ø¨Ù†Ø¯ Ú©Ø±ÛŒÚº', enable: 'Ú†Ø§Ù„Ùˆ Ú©Ø±ÛŒÚº',
    resetPassword: 'Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø¨Ø¯Ù„ÛŒÚº', addUser: 'ÛŒÙˆØ²Ø± Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', phFullName: 'Ù¾ÙˆØ±Ø§ Ù†Ø§Ù…', phEmailLogin: 'Ø§ÛŒ Ù…ÛŒÙ„ (Ù„Ø§Ú¯ Ø§Ù†)', phPhoneLogin: 'Ù…ÙˆØ¨Ø§Ø¦Ù„ (Ù„Ø§Ú¯ Ø§Ù†)',
    phPasswordMin8: 'Ù¾Ø§Ø³ ÙˆØ±Úˆ (Ú©Ù… Ø§Ø² Ú©Ù… 8ØŒ Ø­Ø±ÙˆÙ+Ø§Ø¹Ø¯Ø§Ø¯)', suppliersEyebrow: 'Ø³Ù¾Ù„Ø§Ø¦Ø±Ø²', receiveStock: 'Ø§Ø³Ù¹Ø§Ú© ÙˆØµÙˆÙ„ Ú©Ø±ÛŒÚº', phCostPerUnit: 'ÙÛŒ ÛŒÙˆÙ†Ù¹ Ù„Ø§Ú¯Øª',
    purchaseDone: 'Ø®Ø±ÛŒØ¯Ø§Ø±ÛŒ Ù…ÙˆØµÙˆÙ„ Ø§ÙˆØ± Ø§Ø³Ù¹Ø§Ú© Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”', pnlEyebrow: 'Ù†Ù‚ØµØ§Ù† Ø§ÙˆØ± Ù…Ù†Ø§ÙØ¹', reportDefinitions: 'Ø±Ù¾ÙˆØ±Ù¹ Ú©ÛŒ ØªØ¹Ø±ÛŒÙØ§Øª',
    reportDefinitionsNote: 'Ø¢Ù…Ø¯Ù†ÛŒØŒ Ø±Ø¹Ø§ÛŒØ§ØªØŒ Ù¹ÛŒÚ©Ø³ØŒ ÙˆØ§Ù¾Ø³ÛŒØ§ÚºØŒ Ø§ÙØ¯Ú¾Ø§Ø± ÙØ±ÙˆØ®Øª Ø§ÙˆØ± Ú©Ù„ Ù…Ù†Ø§ÙØ¹ Ù…Ø­ÙÙˆØ¸ Ø´Ø¯Û Ø¨Ù„Ø² Ø§ÙˆØ± ÙˆØ§Ù¾Ø³ÛŒÙˆÚº Ø³Û’ Ø­Ø³Ø§Ø¨ Ú©ÛŒØ§ Ø¬Ø§ØªØ§ ÛÛ’Û”',
    profitNote: 'Ù…Ù†Ø§ÙØ¹', refundsNote: 'ÙˆØ§Ù¾Ø³ÛŒØ§Úº',     securityEyebrow: 'Ø³ÛŒÚ©ÛŒÙˆØ±Ù¹ÛŒ', storeSettings: 'Ø§Ø³Ù¹ÙˆØ± Ø³ÛŒÙ¹Ù†Ú¯Ø²',
    createBackup: 'Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ù†Ø§Ø¦ÛŒÚº', changePasswordHeading: 'Ù¾Ø§Ø³ ÙˆØ±Úˆ ØªØ¨Ø¯ÛŒÙ„ Ú©Ø±ÛŒÚº', currentPassword: 'Ù…ÙˆØ¬ÙˆØ¯Û Ù¾Ø§Ø³ ÙˆØ±Úˆ', newPassword: 'Ù†ÛŒØ§ Ù¾Ø§Ø³ ÙˆØ±Úˆ',
    confirmNewPassword: 'Ù†ÛŒØ§ Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø¯ÙˆØ¨Ø§Ø±Û', updatePassword: 'Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø§Ù¾ÚˆÛŒÙ¹ Ú©Ø±ÛŒÚº', backupsHeading: 'Ø¨ÛŒÚ© Ø§Ù¾Ø³',
    backupsNote: 'Ø¨ÛŒÚ© Ø§Ù¾Ø³ ØµØ±Ù Ø¨Ù†Ø§Ø¦Û’ Ø¬Ø§ Ø³Ú©ØªÛ’ ÛÛŒÚºØŒ ÚˆÛŒÙ„ÛŒÙ¹ Ù†ÛÛŒÚºÛ” Ø¨Ø­Ø§Ù„ÛŒ Ø³Û’ Ù¾ÛÙ„Û’ Ø­ÙØ§Ø¸ØªÛŒ Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ù† Ø¬Ø§ØªØ§ ÛÛ’Û”', restore: 'Ø¨Ø­Ø§Ù„ Ú©Ø±ÛŒÚº',
    startFresh: 'Ù†ÛŒØ§ Ø¢ØºØ§Ø² (Ø±ÛŒ Ø³ÛŒÙ¹)', startFreshNote: 'ØªÙ…Ø§Ù… Ø³ÛŒÙ„Ø²ØŒ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛØŒ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒØ§Úº Ø§ÙˆØ± Ú¯Ø§ÛÚ© Ø±ÛŒÚ©Ø§Ø±Úˆ ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆÚº Ú¯Û’Û” Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ØŒ ÛŒÙˆØ²Ø±Ø² Ø§ÙˆØ± Ø³ÛŒÙ¹Ù†Ú¯Ø² Ø±ÛÛŒÚº Ú¯ÛŒ Ø¬Ø¨ ØªÚ© Ø¢Ù¾ Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ Ø¨Ú¾ÛŒ ÚˆÛŒÙ„ÛŒÙ¹ Ù†Û Ú©Ø±ÛŒÚºÛ” Ù¾ÛÙ„Û’ Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ù†Ø§Ø¦ÛŒÚº!',
    resetShopData: 'Ø¯Ú©Ø§Ù† Ú©Ø§ ÚˆÛŒÙ¹Ø§ Ø±ÛŒ Ø³ÛŒÙ¹ Ú©Ø±ÛŒÚº', online: 'Ø¢Ù† Ù„Ø§Ø¦Ù†', offline: 'Ø¢Ù Ù„Ø§Ø¦Ù†', refresh: 'Ø±ÛŒÙØ±ÛŒØ´', logout: 'Ù„Ø§Ú¯ Ø¢Ø¤Ù¹',
    printerSettings: 'Ù¾Ø±Ù†Ù¹Ø± Ø§ÙˆØ± Ø§Ø³Ú©ÛŒÙ†Ø±', autoPrint: 'ÙØ±ÙˆØ®Øª Ú©Û’ Ø¨Ø¹Ø¯ Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯ Ù¾Ø±Ù†Ù¹', autoPrintNote: 'ÛØ± ÙØ±ÙˆØ®Øª Ú©Û’ Ø¨Ø¹Ø¯ Ø±Ø³ÛŒØ¯ Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯ Ù¾Ø±Ù†Ù¹ ÛÙˆ',
    paperSize: 'Ú©Ø§ØºØ° Ú©Ø§ Ø³Ø§Ø¦Ø²', paper58: '58mm (Ú†Ú¾ÙˆÙ¹Ø§)', paper80: '80mm (Ù…Ø¹Ù…ÙˆÙ„)', paperA4: 'A4 / Ù„ÛŒÙ¹Ø±',
    scanMode: 'Ø§Ø³Ú©ÛŒÙ†Ø± Ù…ÙˆÚˆ', scanModeNote: 'Ø¨Ø§Ø±Ú©ÙˆÚˆ Ø§Ø³Ú©ÛŒÙ†Ø± Ú©ÛŒ Ø¨ÙˆØ±Úˆ Ú©ÛŒ Ø·Ø±Ø­ Ú©Ø§Ù… Ú©Ø±ØªØ§ ÛÛ’ - Ù¾ÛŒ Ø§Ùˆ Ø§ÛŒØ³ Ø³Ø±Ú† Ø¨Ø§Ú©Ø³ Ù…ÛŒÚº Ø§Ø³Ú©ÛŒÙ† Ú©Ø±ÛŒÚº', scanModeAlways: 'Ø§Ø³Ú©ÛŒÙ†Ø± ÛÙ…ÛŒØ´Û ØªÛŒØ§Ø± ÛÛ’', scanModeManual: 'Ø§Ø³Ú©ÛŒÙ†Ø± Ø§Ù†Ù¾Ù¹ Ù¾Ø± ÙÙˆÚ©Ø³ Ú©Û’ Ù„ÛŒÛ’ F3 Ø¯Ø¨Ø§Ø¦ÛŒÚº',
    cloudSynced: 'Ú©Ù„Ø§Ø¤Úˆ Ø³Ù†Ú©', cloudPending: 'Ú©Ù„Ø§Ø¤Úˆ Ø²ÛŒØ±Ù Ø§Ù†ØªØ¸Ø§Ø±', cloudConnecting: 'Ú©Ù„Ø§Ø¤Úˆ Ø¬ÙˆÚ‘ Ø±ÛÛ’ ÛÛŒÚº', waitingFirstSync: 'Ù¾ÛÙ„ÛŒ Ú©Ù„Ø§Ø¤Úˆ Ø³Ù†Ú© Ú©Ø§ Ø§Ù†ØªØ¸Ø§Ø±',
    cloudSyncedAt: 'Ú©Ù„Ø§Ø¤Úˆ Ø³Ù†Ú© ÛÙˆØ§', loadingData: 'ÚˆÛŒÙ¹Ø§ Ù„ÙˆÚˆ ÛÙˆ Ø±ÛØ§ ÛÛ’...', offlineCached: 'Ø¢Ù Ù„Ø§Ø¦Ù† Ù…ÙˆÚˆ - Ù¾Ø±Ø§Ù†Ø§ ÚˆÛŒÙ¹Ø§ Ø¯Ú©Ú¾Ø§ÛŒØ§ Ø¬Ø§ Ø±ÛØ§ ÛÛ’',
    offlineNoCache: 'Ø¢Ù Ù„Ø§Ø¦Ù† ÛÛŒÚº Ø§ÙˆØ± Ú©ÙˆØ¦ÛŒ Ù…Ø­ÙÙˆØ¸ ÚˆÛŒÙ¹Ø§ Ù†ÛÛŒÚºÛ” Ù¾ÛÙ„Û’ Ø§Ù†Ù¹Ø±Ù†ÛŒÙ¹ Ø³Û’ Ø¬ÙˆÚ‘ÛŒÚºÛ”', langSwitch: 'English',
    whEyebrow: 'Ú¯ÙˆØ¯Ø§Ù… Ø§Ù†ØªØ¸Ø§Ù…', whAddItem: 'Ú¯ÙˆØ¯Ø§Ù… Ù…ÛŒÚº Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', whTransfer: 'Ø§Ø³Ù¹Ø§Ú© Ù…Ù†ØªÙ‚Ù„ Ú©Ø±ÛŒÚº', whTransferToProduct: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ùˆ', whTransferToWarehouse: 'Ú¯ÙˆØ¯Ø§Ù… Ú©Ùˆ',
    whLocation: 'Ù„ÙˆÚ©ÛŒØ´Ù†', whSupplier: 'Ø³Ù¾Ù„Ø§Ø¦Ø±', phWhName: 'Ú†ÛŒØ² Ú©Ø§ Ù†Ø§Ù…', phWhLocation: 'Ø¨Ù† / Ù„ÙˆÚ©ÛŒØ´Ù†', phWhSupplier: 'Ø³Ù¾Ù„Ø§Ø¦Ø± (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)',
    phTransferQty: 'ØªØ¹Ø¯Ø§Ø¯', transferDone: 'Ø§Ø³Ù¹Ø§Ú© Ù…Ù†ØªÙ‚Ù„ ÛÙˆ Ú¯ÛŒØ§Û”', linkedProduct: 'Ù„Ù†Ú©Úˆ Ù¾Ø±ÙˆÚˆÚ©Ù¹', linkProduct: 'Ù„Ù†Ú© Ú©Ø±ÛŒÚº', unlinkProduct: 'Ù„Ù†Ú© ÛÙ¹Ø§Ø¦ÛŒÚº',
    searchProductsToLink: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù†Ø§Ù…ØŒ SKU ÛŒØ§ Ú©ÛŒÙ¹ÛŒÚ¯Ø±ÛŒ Ø³Û’ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...', noProductFound: 'Ú©ÙˆØ¦ÛŒ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù†ÛÛŒÚº Ù…Ù„ÛŒÛ”',
    productLabel: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹', addProductManually: '+ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ø®ÙˆØ¯ Ù„Ú©Ú¾ÛŒÚº', searchProducts: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...',
    noMatchingProducts: 'Ú©ÙˆØ¦ÛŒ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù†ÛÛŒÚº Ù…Ù„ÛŒÛ”', clearProduct: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ ÛÙ¹Ø§Ø¦ÛŒÚº',
    productPickHint: 'ØµØ±Ù Ø§Ø³ Ú¯Ø§ÛÚ© Ù¾Ø± Ù…Ø­ÙÙˆØ¸ ÛÙˆØªØ§ ÛÛ’ - Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ Ù¹ÛŒØ¨ Ù…ÛŒÚº Ú©ÙˆØ¦ÛŒ Ù†Ø¦ÛŒ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù†ÛÛŒÚº Ø¨Ù†ØªÛŒÛ”',
    voucherNo: 'ÙˆØ§Ø¤Ú†Ø± Ù†Ù…Ø¨Ø±', pendingInvoice: 'Ø²ÛŒØ±Ù Ø§Ù„ØªÙˆØ§ - Ø³ÛŒÙ„ Ù…Ø­ÙÙˆØ¸ ÛÙˆÙ†Û’ Ù¾Ø± Ù…Ù„Û’ Ú¯Ø§', dateLabel: 'ØªØ§Ø±ÛŒØ®', paymentTerms: 'Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ú©ÛŒ Ø´Ø±Ø§Ø¦Ø·',
    referenceLabel: 'Ø­ÙˆØ§Ù„Û', customerLabelShort: 'Ú¯Ø§ÛÚ©', selectCustomerPh: 'Ú¯Ø§ÛÚ© Ú©Ø§ Ù†Ø§Ù… ÛŒØ§ Ù…ÙˆØ¨Ø§Ø¦Ù„ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...',
    addNewCustomer: 'Ù†ÛŒØ§ Ú¯Ø§ÛÚ© Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addCustomerHelp: 'Ø¯Ø¨Ø§Ù†Û’ Ú©Û’ Ù„ÛŒÛ’ Ú†Ú¾ÙˆØ¦ÛŒÚº',
    customerNamePh: 'Ú¯Ø§ÛÚ© Ú©Ø§ Ù†Ø§Ù…', phoneLabel: 'Ù…ÙˆØ¨Ø§Ø¦Ù„', optionalWord: 'Ø§Ø®ØªÛŒØ§Ø±ÛŒ',
    walkInNameLabel: 'Ø§Ø³ Ø¨Ù„ Ù¾Ø± Ù†Ø§Ù… (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', walkInNamePh: 'Ù…Ø«Ù„Ø§Ù‹ Ø§Ø­Ù…Ø¯ Ø®Ø§Ù†',
    quickAddNote: 'ØµØ±Ù Ù†Ø§Ù… Ø§ÙˆØ± Ù…ÙˆØ¨Ø§Ø¦Ù„Û” Ø´Ù†Ø§Ø®ØªÛŒ Ú©Ø§Ø±ÚˆØŒ Ù¾ØªÛ Ø§ÙˆØ± Ø­Ø¯ Ø§Ø³ Ø³Û’ Ø¨Ø¹Ø¯ Ù…ÛŒÚº Ú¯Ø§ÛÚ© ØµÙØ­Û’ Ø³Û’ Ø¨Ú‘Ú¾Ø§ÛŒØ§ Ø¬Ø§ Ø³Ú©ØªØ§ ÛÛ’Û”',
    saveAndUse: 'Ù…Ø­ÙÙˆØ¸ Ø§ÙˆØ± Ø§Ø³ØªØ¹Ù…Ø§Ù„', savingWord: 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ø±ÛØ§ ÛÛ’...',
    scanCamera: 'Ú©ÛŒÙ…Ø±Û’ Ø³Û’ Ø§Ø³Ú©ÛŒÙ†', amountReceived: 'Ù…ÙˆØµÙˆÙ„ Ø´Ø¯Û Ø±Ù‚Ù…', changeLabel: 'Ø¨Ø§Ù‚ÛŒ Ø±Ù‚Ù…',
    balanceChangeLabel: 'Ø¨Ø§Ù‚ÛŒ Ø±Ù‚Ù… / ØªØ¨Ø¯ÛŒÙ„ÛŒ', additionalDiscount: 'Ø§Ø¶Ø§ÙÛŒ Ø±Ø¹Ø§ÛŒØª', totalQtyLabel: 'Ú©Ù„ ØªØ¹Ø¯Ø§Ø¯',
    totalPacksLabel: 'Ú©Ù„ Ù¾ÛŒÚ©', grandTotalLabel: 'Ú©Ù„ Ø±Ù‚Ù…', saveDraft: 'ÚˆØ±Ø§ÙÙ¹ Ù…Ø­ÙÙˆØ¸ Ú©Ø±ÛŒÚº', draftsLabel: 'ÚˆØ±Ø§ÙÙ¹Ø³',
    printInvoice: 'Ø¨Ù„ Ù¾Ø±Ù†Ù¹ Ú©Ø±ÛŒÚº', completeSale: 'Ø³ÛŒÙ„ Ù…Ú©Ù…Ù„ Ú©Ø±ÛŒÚº', completeAndPrint: 'Ù…Ú©Ù…Ù„ Ú©Ø±ÛŒÚº Ø§ÙˆØ± Ù¾Ø±Ù†Ù¹',
    cancelSale: 'Ù…Ù†Ø³ÙˆØ®', cameraScanTitle: 'Ú©ÛŒÙ…Ø±Û’ Ø³Û’ Ø¨Ø§Ø±Ú©ÙˆÚˆ Ø§Ø³Ú©ÛŒÙ† Ú©Ø±ÛŒÚº', cameraUnsupported: 'Ø§Ø³ Ø¨Ø±Ø§Ø¤Ø²Ø± Ù…ÛŒÚº Ú©ÛŒÙ…Ø±Û’ Ø³Û’ Ø¨Ø§Ø±Ú©ÙˆÚˆ Ø§Ø³Ú©ÛŒÙ†Ù†Ú¯ Ø¯Ø³ØªÛŒØ§Ø¨ Ù†ÛÛŒÚºÛ”',
    cameraDenied: 'Ú©ÛŒÙ…Ø±Û’ ØªÚ© Ø±Ø³Ø§Ø¦ÛŒ Ø³Û’ Ø§Ù†Ú©Ø§Ø± ÛÙˆØ§Û” Ú©ÛŒÙ…Ø±Û’ Ú©ÛŒ Ø§Ø¬Ø§Ø²Øª Ø¯ÛŒÚº Ø§ÙˆØ± Ø¯ÙˆØ¨Ø§Ø±Û Ú©ÙˆØ´Ø´ Ú©Ø±ÛŒÚºØŒ ÛŒØ§ Ù†ÛŒÚ†Û’ Ø¨Ø§Ø±Ú©ÙˆÚˆ Ù„Ú©Ú¾ÛŒÚºÛ”',
    noCamera: 'Ø§Ø³ ÚˆÛŒÙˆØ§Ø¦Ø³ Ù¾Ø± Ú©ÙˆØ¦ÛŒ Ú©ÛŒÙ…Ø±Û Ù†ÛÛŒÚº Ù…Ù„Ø§Û”',
    typeBarcodeLabel: 'Ø¨Ø§Ø±Ú©ÙˆÚˆ Ù„Ú©Ú¾ÛŒÚº ÛŒØ§ Ø§Ø³Ú©ÛŒÙ† Ú©Ø±ÛŒÚº', closeScan: 'Ø¨Ù†Ø¯ Ú©Ø±ÛŒÚº', startScanning: 'Ú©ÛŒÙ…Ø±Û Ø´Ø±ÙˆØ¹ Ú©Ø±ÛŒÚº', stopScanning: 'Ú©ÛŒÙ…Ø±Û Ø¨Ù†Ø¯ Ú©Ø±ÛŒÚº',
    partialPayment: 'Ø¬Ø²ÙˆÛŒ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ', udhaarPayment: 'Ø§ÙØ¯Ú¾Ø§Ø±', deliveryInfo: 'Ø§Ø¶Ø§ÙÛŒ / ÚˆÛŒÙ„ÛŒÙˆØ±ÛŒ Ù…Ø¹Ù„ÙˆÙ…Ø§Øª',
    deliveryInfoNote: 'Ø§Ø®ØªÛŒØ§Ø±ÛŒ - Ù¾Ø±Ù†Ù¹ Ø´Ø¯Û Ø¨Ù„ Ù¾Ø± Ø¯Ú©Ú¾Ø§Ø¦ÛŒ Ø¬Ø§Ø¦Û’ Ú¯ÛŒ', deliverTo: 'ÚˆÛŒÙ„ÛŒÙˆØ± Ú©Ø³ Ú©Ùˆ', deliverAddress: 'ÚˆÛŒÙ„ÛŒÙˆØ±ÛŒ Ú©Ø§ Ù¾ØªÛ',
    clearDelivery: 'ÚˆÛŒÙ„ÛŒÙˆØ±ÛŒ ØµØ§Ù Ú©Ø±ÛŒÚº',
    extraCharge: 'Ø§Ø¶Ø§ÙÛŒ Ú†Ø§Ø±Ø¬', extraChargeNote: 'Ø§Ø®ØªÛŒØ§Ø±ÛŒ - ÛŒÛ Ú†Ø§Ø±Ø¬ Ù¹ÙˆÙ¹Ù„ØŒ Ø¨Ù„ Ø§ÙˆØ± Ú©Ú¾Ø§ØªÛ’ Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§',
    chargeItemPh: 'Ú†ÛŒØ² Ú©Ø§ Ù†Ø§Ù…', chargeTotalLabel: 'Ú†Ø§Ø±Ø¬ Ú©Ù„', clearCharge: 'Ú†Ø§Ø±Ø¬ ØµØ§Ù Ú©Ø±ÛŒÚº',
    transport: 'Ù¹Ø±Ø§Ù†Ø³Ù¾ÙˆØ±Ù¹', trNo: 'Ù¹ÛŒ Ø¢Ø± Ù†Ù…Ø¨Ø±', noCases: 'Ú©ÛŒØ³Ø² Ú©ÛŒ ØªØ¹Ø¯Ø§Ø¯', freightCharges: 'ÙØ±ÛŒÙ¹ Ú†Ø§Ø±Ø¬Ø²',
    deliveryDate: 'ÚˆÛŒÙ„ÛŒÙˆØ±ÛŒ Ú©ÛŒ ØªØ§Ø±ÛŒØ®', orderTaker: 'Ø¢Ø±ÚˆØ± Ù„ÛŒÙ†Û’ ÙˆØ§Ù„Ø§', salesPerson: 'Ø³ÛŒÙ„Ø² Ù¾Ø±Ø³Ù†', packedBy: 'Ù¾ÛŒÚ© Ú©Ø±Ù†Û’ ÙˆØ§Ù„Ø§',
    preparedBy: 'ØªÛŒØ§Ø± Ú©Ø±Ù†Û’ ÙˆØ§Ù„Ø§', checkedBy: 'Ú†ÛŒÚ© Ú©Ø±Ù†Û’ ÙˆØ§Ù„Ø§', locationLabel: 'Ù„ÙˆÚ©ÛŒØ´Ù†', removeLabel: 'ÛÙ¹Ø§Ø¦ÛŒÚº',
    amountWord: 'Ø±Ù‚Ù…', quantityWord: 'ØªØ¹Ø¯Ø§Ø¯', qtyShort: 'ØªØ¹Ø¯Ø§Ø¯', unitLabelWord: 'Ø§Ú©Ø§Ø¦ÛŒ', rateLabel: 'Ø±ÛŒÙ¹',
    totalWord: 'Ú©Ù„', draftSavedMsg: 'ÚˆØ±Ø§ÙÙ¹ Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”', draftDeletedMsg: 'ÚˆØ±Ø§ÙÙ¹ ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”', draftLoadedMsg: 'ÚˆØ±Ø§ÙÙ¹ Ù„ÙˆÚˆ ÛÙˆ Ú¯ÛŒØ§Û”',
    billWord: 'Ø¨Ù„', whatsappBill: 'ÙˆØ§Ù¹Ø³ Ø§ÛŒÙ¾ Ø¨Ù„', noWhatsapp: 'ÙˆØ§Ù¹Ø³ Ø§ÛŒÙ¾ Ù†Ù…Ø¨Ø± Ù†ÛÛŒÚº',
    unavailable: 'Ø¯Ø³ØªÛŒØ§Ø¨ Ù†ÛÛŒÚº', notSavedPreview: 'Ù¾Ø±ÛŒ ÙˆÛŒÙˆ - Ù…Ø­ÙÙˆØ¸ Ù†ÛÛŒÚº', loadingDrafts: 'Ú©Ú¾ÙˆÙ„ÛŒÚº', openDrafts: 'ÚˆØ±Ø§ÙÙ¹ Ú©Ú¾ÙˆÙ„ÛŒÚº',
    saveDraftFirst: 'Ù¾ÛÙ„Û’ ÚˆØ±Ø§ÙÙ¹ Ù…Ø­ÙÙˆØ¸ Ú©Ø±ÛŒÚº', noDrafts: 'Ø§Ø¨Ú¾ÛŒ Ú©ÙˆØ¦ÛŒ ÚˆØ±Ø§ÙÙ¹ Ù…Ø­ÙÙˆØ¸ Ù†ÛÛŒÚºÛ”', createdBy2: 'Ø¨Ø°Ø±ÛŒØ¹Û', itemsShort: 'Ø¢Ø¦Ù¹Ù…Ø²',
    newSaleConfirm: 'Ù†Ø¦ÛŒ Ø³ÛŒÙ„ Ø´Ø±ÙˆØ¹ Ú©Ø±ÛŒÚºØŸ Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù„ ØµØ§Ù ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”', cancelSaleConfirm: 'Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® Ú©Ø±ÛŒÚºØŸ Ø¢Ø¦Ù¹Ù…Ø² ØµØ§Ù ÛÙˆ Ø¬Ø§Ø¦ÛŒÚº Ú¯Û’Û”',
    printPreviewNote: 'Ù†ÛŒÚ†Û’ Ø¨Ù„ Ø§ÛŒÚ© Ù¾Ø±ÛŒ ÙˆÛŒÙˆ ÛÛ’Û” Ø§Ù†ÙˆØ§Ø¦Ø³ Ù†Ù…Ø¨Ø± Ú©Û’ Ù„ÛŒÛ’ Ø³ÛŒÙ„ Ù…Ú©Ù…Ù„ Ú©Ø±ÛŒÚºÛ”',
    refreshHint: 'F2 Ù…Ú©Ù…Ù„ØŒ F3 Ø§Ø³Ú©ÛŒÙ†ØŒ F4 Ù¾Ø±Ù†Ù¹',
    cameraNote: 'Ø¨Ø§Ø±Ú©ÙˆÚˆ Ú©Ùˆ ÙØ±ÛŒÙ… Ú©Û’ Ø§Ù†Ø¯Ø± Ø±Ú©Ú¾ÛŒÚº', deleteDraftConfirm: 'ÛŒÛ ÚˆØ±Ø§ÙÙ¹ ÚˆÛŒÙ„ÛŒÙ¹ Ú©Ø±ÛŒÚºØŸ',
    balanceForCustomer: 'Ø§ÙØ¯Ú¾Ø§Ø± Ø¨ÛŒÙ„Ù†Ø³', discountOn: 'Ø±Ø¹Ø§ÛŒØª', walkInCustomer: 'Ø¹Ù…ÙˆÙ…ÛŒ Ú¯Ø§ÛÚ©',
    completeSaleBlockedCart: 'Ø³ÛŒÙ„ Ù…Ú©Ù…Ù„ Ú©Ø±Ù†Û’ Ø³Û’ Ù¾ÛÙ„Û’ Ú©Ù… Ø§Ø² Ú©Ù… Ø§ÛŒÚ© Ø¢Ø¦Ù¹Ù… Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚºÛ”',
    cashNeedsFull: 'Ù…ÙˆØµÙˆÙ„ Ø´Ø¯Û Ø±Ù‚Ù… Ú©Ù„ Ø±Ù‚Ù… Ø³Û’ Ú©Ù… ÛÛ’Û” Ù¾ÙˆØ±ÛŒ Ø±Ù‚Ù… Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚº ÛŒØ§ Ø¬Ø²ÙˆÛŒ/Ø§ÙØ¯Ú¾Ø§Ø± Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚºÛ”',
    partialNeedsCustomer: 'Ø§ÙØ¯Ú¾Ø§Ø± Ú†Ú¾ÙˆÚ‘Ù†Û’ Ø³Û’ Ù¾ÛÙ„Û’ Ø±Ø¬Ø³Ù¹Ø±Úˆ Ú¯Ø§ÛÚ© Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚºÛ”',
    quantityTooHigh: 'ØµØ±Ù {stock} {unit} {name} Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ù…ÙˆØ¬ÙˆØ¯ ÛÛŒÚº',
    todayLabel: 'Ø¢Ø¬', saleCompleteMessage: 'Ø³ÛŒÙ„ Ú©Ø§Ù…ÛŒØ§Ø¨ÛŒ Ø³Û’ Ù…Ú©Ù…Ù„ ÛÙˆØ¦ÛŒÛ”',
    reverseBillTitle: 'Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ù„ÙˆÙ¹Ø§Ø¦ÛŒÚº', reverseBillHelp: 'Ù¾ÙˆØ±Ø§ Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚºØŒ ÛŒØ§ ØµØ±Ù Ú©Ú†Ú¾ Ø§Ø´ÛŒØ§Ø¡ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚºÛ” Ø§Ø³Ù¹Ø§Ú© Ø§ÙˆØ± Ø§ÙØ¯Ú¾Ø§Ø± Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯ Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ø¬Ø§Ø¦ÛŒÚº Ú¯Û’Û”',
    reverseWholeBill: 'Ù¾ÙˆØ±Ø§ Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚº', reverseSelectedItems: 'Ù…Ù†ØªØ®Ø¨ Ø§Ø´ÛŒØ§Ø¡ ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚº', reverseItems: 'Ø§Ø´ÛŒØ§Ø¡ ÙˆØ§Ù¾Ø³',
    canStillReturn: 'Ø§Ø¨Ú¾ÛŒ ÙˆØ§Ù¾Ø³ ÛÙˆ Ø³Ú©ØªØ§', alreadyReversed: 'Ù¾ÛÙ„Û’ ÙˆØ§Ù¾Ø³ Ø´Ø¯Û', reverseNoItems: 'Ú©Ù… Ø§Ø² Ú©Ù… Ø§ÛŒÚ© Ø¢Ø¦Ù¹Ù…Ù† ÙˆØ§Ù¾Ø³ Ú©Ø±Ù†Û’ Ú©Û’ Ù„ÛŒÛ’ Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚºÛ”',
    reverseDone: 'Ø¨Ù„ ÙˆØ§Ù¾Ø³ ÛÙˆ Ú¯ÛŒØ§ Ø§ÙˆØ± Ø§Ø³Ù¹Ø§Ú© Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”', openKhata: 'Ú©Ú¾Ø§ØªÛ Ú©Ú¾ÙˆÙ„ÛŒÚº', openKhataHelp: 'Ø§Ø³ Ú¯Ø§ÛÚ© Ú©ÛŒ ØªØ§Ø±ÛŒØ®ØŒ ÙˆÙ‚ØªØŒ Ø±Ù‚Ù… Ø§ÙˆØ± Ø§Ø´ÛŒØ§Ø¡', whatsappSendHelp: 'ÛŒÛ Ø¨Ù„ ÙˆØ§Ù¹Ø³ Ø§ÛŒÙ¾ Ù¾Ø± Ø¨Ú¾ÛŒØ¬ÛŒÚº',
    printBill: 'Ø¨Ù„ Ù¾Ø±Ù†Ù¹ Ú©Ø±ÛŒÚº', printBillHelp: 'ÚˆÛŒØ²Ø§Ø¦Ù† Ø´Ø¯Û Ø¨Ù„ Ù¾Ø±Ù†Ù¹ Ú©Ø±ÛŒÚº', billReversedBadge: 'ÙˆØ§Ù¾Ø³ Ø´Ø¯Û',
    searchLowStock: 'Ú©Ù… Ø§Ø³Ù¹Ø§Ú© Ø§Ø´ÛŒØ§Ø¡ ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...', loadMore: 'Ù…Ø²ÛŒØ¯ Ø¯Ú©Ú¾Ø§Ø¦ÛŒÚº', showingCount: 'Ø¯Ú©Ú¾Ø§ÛŒØ§ Ø¬Ø§ Ø±ÛØ§ ÛÛ’',
    addStock: 'Ø§Ø³Ù¹Ø§Ú© Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addStockTitle: 'Ø§Ø³Ù¹Ø§Ú© Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº', addStockQty: 'Ø´Ø§Ù…Ù„ Ú©Ø±Ù†Û’ Ú©ÛŒ ØªØ¹Ø¯Ø§Ø¯', addStockDone: 'Ø§Ø³Ù¹Ø§Ú© Ø´Ø§Ù…Ù„ ÛÙˆ Ú¯ÛŒØ§ Ø§ÙˆØ± Ø§Ù†ÙˆÛŒÙ†Ù¹Ø±ÛŒ Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ú¯Ø¦ÛŒÛ”',
    setStockExact: 'Ø§Ø³Ù¹Ø§Ú© Ù…Ú©Ù…Ù„ Ø·Û’ Ú©Ø±ÛŒÚº', stockNow: 'Ù…ÙˆØ¬ÙˆØ¯Û Ø§Ø³Ù¹Ø§Ú©', stockAfter: 'Ø§Ø³ Ú©Û’ Ø¨Ø¹Ø¯', inBoree: 'Ø¨ÙˆØ±ÛŒÙˆÚº Ù…ÛŒÚº', inCarton: 'Ú©Ø§Ø±Ù¹Ù†ÙˆÚº Ù…ÛŒÚº',
    totalProductsLabel: 'Ú©Ù„ Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³', totalUdharLabel: 'Ú©Ù„ Ø§ÙØ¯Ú¾Ø§Ø±', udharCustomersLabel: 'Ø§ÙØ¯Ú¾Ø§Ø± Ú¯Ø§ÛÚ©', todayBillsLabel: 'Ø¢Ø¬ Ú©Û’ Ø¨Ù„',
    todayCreditNote: 'Ø¢Ø¬ Ú©Ø§ Ø¨Ù„ØŒ Ø§Ø¨Ú¾ÛŒ ÙˆØµÙˆÙ„ ÛÙˆÙ†Ø§ Ø¨Ø§Ù‚ÛŒ ÛÛ’', netSalesNote: 'ØµØ±Ù Ù†Ù‚Ø¯ Ø§ÙˆØ± Ú©Ø§Ø±Úˆ', cashCollectedLabel: 'Ù†Ù‚Ø¯/Ú©Ø§Ø±Úˆ ÙˆØµÙˆÙ„ Ø´Ø¯Û',
    whKgPerBoree: 'ÙÛŒ Ø¨ÙˆØ±ÛŒ Ú©Ù„Ùˆ', whPcsPerCarton: 'ÙÛŒ Ú©Ø§Ø±Ù¹Ù† Ø¹Ø¯Ø¯', whBores: 'Ø¨ÙˆØ±ÛŒØ§Úº', whAddToProduct: 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù…ÛŒÚº Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº',
    whConvertNote: 'Ú¯ÙˆØ¯Ø§Ù… Ø³Û’ Ø¨ÙˆØ±ÛŒØ§Úº Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº - Ú¯ÙˆØ¯Ø§Ù… Ø³Û’ Ú©Ù… ÛÙˆÚº Ú¯ÛŒ Ø§ÙˆØ± Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ø§ÙˆØ± Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚº Ú¯ÛŒÛ”',
    whNoLink: 'Ù¾ÛÙ„Û’ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù„Ù†Ú© Ú©Ø±ÛŒÚº', kgPerBoreePh: 'Ø§ÛŒÚ© Ø¨ÙˆØ±ÛŒ Ù…ÛŒÚº Ú©Ù„Ùˆ', pcsPerCartonPh: 'Ø§ÛŒÚ© Ú©Ø§Ø±Ù¹Ù† Ù…ÛŒÚº Ø¹Ø¯Ø¯',
    kgPerBoreeLabel: 'ÙÛŒ Ø¨ÙˆØ±ÛŒ Ú©Ù„Ùˆ', pcsPerCartonLabel: 'ÙÛŒ Ú©Ø§Ø±Ù¹Ù† Ø¹Ø¯Ø¯', packSpec: 'Ù¾ÛŒÚ© Ø³Ø§Ø¦Ø²',
    uomTitle: 'Ø¯ÙˆØ³Ø±ÛŒ ÛŒÙˆÙ†Ù¹ Ù…ÛŒÚº Ø¨ÛŒÚ†ÛŒÚº', uomUnit: 'ÛŒÙˆÙ†Ù¹', uomQty: 'Ø§ÛŒÚ© Ù…ÛŒÚº Ú©ØªÙ†Û’', uomQtyPh: 'Ù…Ø«Ù„Ø§Ù‹ 6',
    uomPrice: 'Ø§Ø³ ÛŒÙˆÙ†Ù¹ Ú©ÛŒ Ù‚ÛŒÙ…Øª', uomPricePh: 'Ø®Ø§Ù„ÛŒ = Ø®ÙˆØ¯Ú©Ø§Ø±', uomAdd: '+ ÛŒÙˆÙ†Ù¹ Ø´Ø§Ù…Ù„ Ú©Ø±ÛŒÚº',
    uomNote: 'Ù‚ÛŒÙ…Øª Ø®Ø§Ù„ÛŒ Ú†Ú¾ÙˆÚ‘ÛŒÚº ØªÙˆ Ø¨Ù†ÛŒØ§Ø¯ÛŒ Ù‚ÛŒÙ…Øª Ø³Û’ Ø®ÙˆØ¯ Ù†Ú©Ù„ Ø¢Ø¦Û’ Ú¯ÛŒÛ” Ù†Ù…Ø¨Ø± Ø¨ØªØ§ØªØ§ ÛÛ’ Ú©Û Ú†Ú¾ÙˆÙ¹ÛŒ ÛŒÙˆÙ†Ù¹ Ú©ÛŒ Ú©ØªÙ†ÛŒ Ø§Ú©Ø§Ø¦ÛŒØ§Úº Ø¨Ú‘ÛŒ ÛŒÙˆÙ†Ù¹ Ù…ÛŒÚº Ø¢ØªÛŒ ÛÛŒÚºØŒ Ù…Ø«Ù„Ø§Ù‹ 1 Ø¨Ø§Ú©Ø³ = 6 Ù¾ÛŒÚ© ÛŒØ§ 1 Ù¾ÛŒÚ© = 6 Ø¹Ø¯Ø¯Û”',
    stockAddedMsg: 'Ø§Ø³Ù¹Ø§Ú© Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ø§ÙˆØ± Ø§Ù†ÙˆÛŒÙ†Ù¹Ø±ÛŒ Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆ Ú¯ÛŒØ§Û”', noUdharYet: 'Ø§Ø¨Ú¾ÛŒ Ú©ÙˆØ¦ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± Ù†ÛÛŒÚºÛ”',
    showUdharFirst: 'Ø§ÙØ¯Ú¾Ø§Ø± ÙˆØ§Ù„Û’ Ú¯Ø§ÛÚ©', selectCustomerToBill: 'Ø¨Ù„ Ø¨Ù†Ø§Ù†Û’ Ú©Û’ Ù„ÛŒÛ’ Ú¯Ø§ÛÚ© Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚº',
    allBills: 'ØªÙ…Ø§Ù… Ø¨Ù„', recentBillsOnly: 'Ø­Ø§Ù„ÛŒÛ', searchBills: 'Ø§Ù†ÙˆØ§Ø¦Ø³ ÛŒØ§ Ú¯Ø§ÛÚ© ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...'
  }
};
const t = key => (STRINGS[LANG] && STRINGS[LANG][key]) || STRINGS.en[key] || key;
function applyLangToDocument() {
  const rtl = LANG === 'ur';
  document.documentElement.setAttribute('dir', rtl ? 'rtl' : 'ltr');
  document.documentElement.setAttribute('lang', rtl ? 'ur' : 'en');
}
applyLangToDocument();

const loadJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (_) { return fallback; }
};
const saveJson = (key, value) => localStorage.setItem(key, JSON.stringify(value));

// The POS tab is unmounted when the cashier moves to another page, which used to throw away the open
// bill. The bill is mirrored into localStorage so switching to Products and back brings the same cart
// and customer with it. It is cleared by Complete, New Sale and Cancel Sale, so a finished bill never
// comes back on its own.
const posDraftKey = 'faislabadi-pos-open-bill-v1';
function readPosDraft() {
  const draft = loadJson(posDraftKey, null);
  return draft && typeof draft === 'object' ? draft : null;
}
// The khata popup is opened over and over for the same customers, so the last ledger is kept in memory
// for the session. The popup paints that copy at once and refreshes it in the background, instead of
// showing "loading" while the same rows come down the wire again.
const khataLedgerCache = {};

// --- Offline queue for udhaar payments, new udhaar entries and returns -----------------
// These are recorded on the device while the internet is down, kept here, and handed to /api/sync
// once the network returns. Every entry carries a clientId, and the server skips any clientId it
// has already recorded, so a payment can never be taken twice and a return can never restock twice.
// True when the request never reached the server (no internet, server asleep, request aborted).
// A response with a status is a real answer from the server, even a failing one.
const isNetworkFailure = err => !err || err.status === undefined;
const actionQueueListeners = new Set();
function readActionQueue() {
  const list = loadJson(actionQueueKey, []);
  return Array.isArray(list) ? list : [];
}
function writeActionQueue(list) {
  saveJson(actionQueueKey, list);
  for (const listener of actionQueueListeners) listener(list.length);
}
function queuedActionCount() {
  return readActionQueue().length;
}
function useQueuedActionCount() {
  const [count, setCount] = useState(queuedActionCount);
  useEffect(() => {
    actionQueueListeners.add(setCount);
    setCount(queuedActionCount());
    return () => { actionQueueListeners.delete(setCount); };
  }, []);
  return count;
}
// Returns true when the entry was stored, false when an identical one is already waiting, so a
// repeated tap on the same open form cannot queue the same money twice.
function queueAction(type, body) {
  const list = readActionQueue();
  const signatureBody = { ...body };
  delete signatureBody.clientId;
  const signature = `${type}|${JSON.stringify(signatureBody)}`;
  if (list.some(item => item.signature === signature)) return false;
  list.push({
    type,
    body: { ...body, clientId: `offline_${Date.now()}_${Math.floor(Math.random() * 1e6)}` },
    signature,
    at: new Date().toISOString()
  });
  writeActionQueue(list);
  return true;
}
// Sends everything waiting. Entries the server applied (or recognised as already recorded) are
// dropped. An entry the server refused for a real reason is reported and dropped too, otherwise it
// would retry forever and hold up the entries behind it. A network failure keeps the whole queue.
async function flushActionQueue(client) {
  const list = readActionQueue();
  if (!list.length) return { synced: 0, remaining: 0, errors: [] };
  const body = { udharEntries: [], payments: [], returns: [], customers: [] };
  for (const item of list) {
    if (item.type === 'udhar') body.udharEntries.push(item.body);
    else if (item.type === 'payment') body.payments.push(item.body);
    else if (item.type === 'return') body.returns.push(item.body);
    else if (item.type === 'customer') body.customers.push(item.body);
  }
  try {
    const result = await client.post('/api/sync', body);
    const statuses = new Map(((result && result.results) || []).map(row => [`${row.type}|${row.clientId}`, row]));
    const errors = [];
    const remaining = [];
    for (const item of list) {
      const row = statuses.get(`${item.type}|${item.body.clientId}`);
      if (row && row.status === 'failed') errors.push(friendlyError(row.error || 'Rejected by server'));
      else if (!row) remaining.push(item);
    }
    writeActionQueue(remaining);
    return { synced: list.length - remaining.length, remaining: remaining.length, errors };
  } catch (err) {
    if (isNetworkFailure(err)) return { synced: 0, remaining: list.length, errors: [] };
    return { synced: 0, remaining: list.length, errors: [friendlyError(err)] };
  }
}
function friendlyErrorQueued(count, errors) {
  const reason = errors.filter(Boolean).join(' ');
  if (reason) return `${count} offline entr${count === 1 ? 'y' : 'ies'} could not be applied: ${reason}`;
  return `${count} offline entr${count === 1 ? 'y is' : 'ies are'} waiting to sync.`;
}
// Shown after an action was stored on the device instead of the server, so the cashier knows the
// entry is safe and will appear on its own.
function offlineSavedMessage(amount, kind) {
  const what = kind === 'payment' ? (LANG === 'ur' ? 'ÙˆØµÙˆÙ„ÛŒ' : 'Payment') : kind === 'return' ? (LANG === 'ur' ? 'ÙˆØ§Ù¾Ø³ÛŒ' : 'Return') : (LANG === 'ur' ? 'Ø§ÙØ¯Ú¾Ø§Ø±' : 'Udhar');
  const saved = LANG === 'ur' ? `${what} Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯Ø¦ÛŒÛ” ÛŒÛ Ø§Ù†ØªØ±Ù†Øª Ø¢Ù†Û’ Ù¾Ø± Ø®ÙˆØ¯Ú©Ø§Ø± Ø·ÙˆØ± Ù¾Ø± Ø³Ù†Ú© ÛÙˆ Ú¯Ø¦ÛŒÛ”` : `${what} saved on this device. It will sync automatically when the internet returns.`;
  return Number(amount) > 0 ? `${money(amount)} â€” ${saved}` : saved;
}
const ERROR_UR = [
  [/billing history\. Mark it Inactive/i, 'Ø§Ø³ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©ÛŒ Ø¨Ù„Ù†Ú¯ Ú©ÛŒ ØªØ§Ø±ÛŒØ® ÛÛ’Û” ÚˆÛŒÙ„ÛŒÙ¹ Ú©Û’ Ø¨Ø¬Ø§Ø¦Û’ Ø§Ø³Û’ "Ø¨Ù†Ø¯ (Inactive)" Ú©Ø± Ø¯ÛŒÚº ØªØ§Ú©Û Ù¾Ø±Ø§Ù†Û’ Ø¨Ù„ Ø¯Ø±Ø³Øª Ø±ÛÛŒÚºÛ”'],
  [/Permission denied/i, 'Ø¢Ù¾ Ú©Ùˆ Ø§Ø¬Ø§Ø²Øª Ù†ÛÛŒÚº ÛÛ’Û”'],
  [/Not enough stock for (.+)/i, null],
  [/Customer name is required/i, 'Ú¯Ø§ÛÚ© Ú©Ø§ Ù†Ø§Ù… Ù„Ø§Ø²Ù…ÛŒ ÛÛ’Û”'],
  [/registered customer/i, 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©Û’ Ù„ÛŒÛ’ Ø±Ø¬Ø³Ù¹Ø±Úˆ Ú¯Ø§ÛÚ© Ø¶Ø±ÙˆØ±ÛŒ ÛÛ’Û”'],
  [/more than the udhar balance/i, 'Ø±Ù‚Ù… Ø§ÙØ¯Ú¾Ø§Ø± Ú©Û’ Ø¨Ù‚Ø§ÛŒØ§ Ø³Û’ Ø²ÛŒØ§Ø¯Û ÛÛ’Û”'],
  [/already been fully returned/i, 'ÛŒÛ Ø¨Ù„ Ù¾ÛÙ„Û’ Ù…Ú©Ù…Ù„ ÙˆØ§Ù¾Ø³ ÛÙˆ Ú†Ú©Ø§ ÛÛ’Û”'],
  [/Cannot return more than/i, 'Ø§ØªÙ†ÛŒ Ù…Ù‚Ø¯Ø§Ø± ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªÛŒ Ø¬ØªÙ†ÛŒ Ø®Ø±ÛŒØ¯ÛŒ Ú¯Ø¦ÛŒ ØªÚ¾ÛŒÛ”'],
  [/temporarily unavailable|weak right now/i, 'Ø§Ø³Ù¹ÙˆØ± ÚˆÛŒÙ¹Ø§Ø¨ÛŒØ³ Ø¹Ø§Ø±Ø¶ÛŒ Ø·ÙˆØ± Ù¾Ø± Ø³Ø³Øª ÛÛ’Û” Ú†Ù†Ø¯ Ø³ÛŒÚ©Ù†Úˆ Ø¨Ø¹Ø¯ Ø¯ÙˆØ¨Ø§Ø±Û Ú©ÙˆØ´Ø´ Ú©Ø±ÛŒÚºÛ”']
];
const friendlyError = error => {
  const raw = String((error && error.message) || 'Request failed');
  if (/Failed to fetch/i.test(raw)) {
    return LANG === 'ur' ? 'Ø¢Ù¾ Ø¢Ù Ù„Ø§Ø¦Ù† ÛÛŒÚºÛ” Ú©Ú†Ú¾ ÙÛŒÚ†Ø±Ø² Ù…Ø­Ø¯ÙˆØ¯ ÛÙˆ Ø³Ú©ØªÛ’ ÛÛŒÚºÛ”' : 'You are offline. Some features may be limited.';
  }
  if (LANG === 'ur') {
    for (const [pattern, replacement] of ERROR_UR) {
      if (replacement !== null && pattern.test(raw)) return raw.replace(pattern, replacement);
    }
  }
  return raw;
};

let _confirmResolve = null;
let _confirmState = { show: false, title: '', message: '' };

function askConfirm(title, message) {
  return new Promise(function(resolve) {
    _confirmResolve = resolve;
    _confirmState = { show: true, title: title, message: message };
    renderConfirm();
  });
}

function renderConfirm() {
  var el = document.getElementById('confirm-modal-root');
  if (!el) {
    el = document.createElement('div');
    el.id = 'confirm-modal-root';
    document.body.appendChild(el);
  }
  if (!_confirmState.show) { el.innerHTML = ''; return; }
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:10000;display:flex;align-items:center;justify-content:center;';
  var card = document.createElement('div');
  card.style.cssText = 'background:#fff;border-radius:14px;padding:24px;max-width:380px;width:90%;box-shadow:0 8px 32px rgba(0,0,0,0.25);text-align:center;';
  var titleEl = document.createElement('h3');
  titleEl.textContent = _confirmState.title;
  titleEl.style.cssText = 'margin:0 0 12px;font-size:18px;color:#1a1a2e;';
  var msgEl = document.createElement('p');
  msgEl.textContent = _confirmState.message;
  msgEl.style.cssText = 'margin:0 0 20px;font-size:14px;color:#555;white-space:pre-line;line-height:1.5;';
  var btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:10px;justify-content:center;';
  var cancelBtn = document.createElement('button');
  cancelBtn.textContent = LANG === 'ur' ? 'Ù…Ù†Ø³ÙˆØ®' : 'Cancel';
  cancelBtn.style.cssText = 'padding:10px 24px;border-radius:8px;border:1px solid #ccc;background:#fff;font-size:15px;font-weight:600;cursor:pointer;min-width:80px;';
  var okBtn = document.createElement('button');
  okBtn.textContent = LANG === 'ur' ? 'Ù¹Ú¾ÛŒÚ© ÛÛ’' : 'OK';
  okBtn.style.cssText = 'padding:10px 24px;border-radius:8px;border:none;background:#c0392b;color:#fff;font-size:15px;font-weight:600;cursor:pointer;min-width:80px;';
  cancelBtn.onclick = function() { _confirmState.show = false; renderConfirm(); if (_confirmResolve) _confirmResolve(false); };
  okBtn.onclick = function() { _confirmState.show = false; renderConfirm(); if (_confirmResolve) _confirmResolve(true); };
  overlay.onclick = function(e) { if (e.target === overlay) { _confirmState.show = false; renderConfirm(); if (_confirmResolve) _confirmResolve(false); } };
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(okBtn);
  card.appendChild(titleEl);
  card.appendChild(msgEl);
  card.appendChild(btnRow);
  overlay.appendChild(card);
  el.innerHTML = '';
  el.appendChild(overlay);
}

function Badge({ children, tone = 'neutral' }) {
  return h('span', { className: `badge ${tone}` }, children);
}

function apiClient(token, setOnline) {
  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });
    setOnline(true);
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) {
      // The status tells the offline queue apart from a real refusal: a failed fetch has no status
      // (keep the entry queued), while a 4xx/5xx answer is the server saying no.
      const error = new Error(payload.message || payload.error || 'Request failed');
      error.status = response.status;
      throw error;
    }
    return payload;
  }
  async function exportCsv(path, filename) {
    const response = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) throw new Error('Export failed');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'export.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  return {
    get: path => request(path),
    post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
    put: (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body) }),
    del: path => request(path, { method: 'DELETE' }),
    exportCsv
  };
}

function LangToggle({ className = 'secondary', tick }) {
  return h('button', { className, onClick: () => { setLang(LANG === 'ur' ? 'en' : 'ur'); if (tick) tick(v => v + 1); } }, t('langSwitch'));
}
function setLang(lang) {
  LANG = lang;
  try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
  applyLangToDocument();
}

function Login({ onLogin, langTick, bumpLang }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const isOffline = !navigator.onLine;
  async function submit(event) {
    event.preventDefault();
    setError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login, password })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Login failed');
      saveJson(stateKey, payload);
      var cachedUsers = loadJson(usersCacheKey, []);
      var existing = cachedUsers.findIndex(function(u) { return u.id === payload.user.id; });
      if (existing >= 0) cachedUsers[existing] = payload.user;
      else cachedUsers.push(payload.user);
      saveJson(usersCacheKey, cachedUsers);
      onLogin(payload);
    } catch (err) {
      if (/fetch/i.test(String(err.message)) || isOffline) {
        var cachedUsers2 = loadJson(usersCacheKey, []);
        var matched = cachedUsers2.find(function(u) {
          return u.email.toLowerCase() === login.trim().toLowerCase() || String(u.phone).replace(/[\s-]/g, '') === login.replace(/[\s-]/g, '');
        });
        if (matched) {
          saveJson(stateKey, { token: 'offline-token', user: matched, permissions: matched.role === 'Admin' ? ['*'] : matched.role === 'Manager' ? permissionsList.Manager : permissionsList.Cashier });
          onLogin({ token: 'offline-token', user: matched });
        } else {
          setError(t('loginNoServer'));
        }
      } else {
        setError(friendlyError(err));
      }
    }
  }
  return h('main', { className: 'login-page' },
    h('form', { className: 'login-card', onSubmit: submit },
      h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, h(LangToggle, { tick: bumpLang })),
      h('div', { className: 'brand login-brand' }, h('img', { className: 'brand-logo', src: 'logo.png?v=27', alt: '' }), h('div', null, h('strong', null, 'Faislabadi'), h('small', null, 'GENERAL STORE POS'))),
      h('p', { className: 'eyebrow' }, t('secureLogin')),
      h('h1', null, t('signInToPos')),
      isOffline && h('div', { className: 'notice' }, t('offlineModeNotice')),
      h('label', null, t('emailOrPhone')),
      h('input', { value: login, onChange: event => setLogin(event.target.value), autoComplete: 'username', required: true, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'email' }),
      h('label', null, t('password')),
      h('input', { value: password, onChange: event => setPassword(event.target.value), type: 'password', autoComplete: 'current-password', required: true }),
      error && h('div', { className: 'notice danger' }, error),
      h('button', { className: 'primary', type: 'submit' }, t('signIn')),
      h('div', { className: 'login-hints' },
        h('p', { className: 'login-hint' }, LANG === 'ur' ? 'Ø§ÛŒÚˆÙ…Ù†: sohaib@faislabadi.pk ÛŒØ§ 03074224449' : 'Admin: sohaib@faislabadi.pk or 03716055841'),
        h('p', { className: 'login-hint' }, LANG === 'ur' ? 'Ù…ÛŒÙ†ÛŒØ¬Ø±: akmal@faislabadi.pk ÛŒØ§ 03024503010' : 'Manager: akmal@faislabadi.pk or 03024503010'))));
}

function Metric({ title, value, note, sub, tone }) {
  return h('article', { className: 'metric-card' + (tone ? ' ' + tone : '') }, h('p', null, title), h('h3', null, value), note ? h('small', null, note) : null, sub ? h('small', { className: 'metric-sub' }, sub) : null);
}

const LOW_STOCK_PAGE = 15;
const BILLS_PAGE = 10;

function stockPackLabel(product) {
  const bits = [];
  if (Number(product.kgPerBoree) > 0) bits.push(`${product.kgPerBoree} ${LANG === 'ur' ? 'Ú©Ù„Ùˆ' : 'kg'}/${LANG === 'ur' ? 'Ø¨ÙˆØ±ÛŒ' : 'boree'}`);
  if (Number(product.pcsPerCarton) > 0) bits.push(`${product.pcsPerCarton} ${LANG === 'ur' ? 'Ø¹Ø¯Ø¯' : 'pcs'}/${LANG === 'ur' ? 'Ú©Ø§Ø±Ù¹Ù†' : 'carton'}`);
  return bits;
}

function StockAddModal({ product, client, refresh, onClose }) {
  const [qty, setQty] = useState('');
  const [convert, setConvert] = useState('none');
  const [mode, setMode] = useState('add');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const qtyNum = Number(qty) || 0;
  const factor = convert === 'boree' ? Number(product.kgPerBoree || 0) : convert === 'carton' ? Number(product.pcsPerCarton || 0) : 1;
  const willAdd = Math.round(qtyNum * factor * 1000) / 1000;
  const after = mode === 'set' ? willAdd : Math.round((Number(product.stock || 0) + willAdd) * 1000) / 1000;
  async function save() {
    if (!(qtyNum > 0)) { setMessage(LANG === 'ur' ? 'Ù¹Ú¾ÛŒÚ© ØªØ¹Ø¯Ø§Ø¯ Ù„Ú©Ú¾ÛŒÚºÛ”' : 'Enter a quantity greater than 0.'); return; }
    if (convert !== 'none' && !(factor > 0)) { setMessage(LANG === 'ur' ? 'Ù¾ÛÙ„Û’ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù…ÛŒÚº ÙÛŒ Ø¨ÙˆØ±ÛŒ Ú©Ù„Ùˆ / ÙÛŒ Ú©Ø§Ø±Ù¹Ù† Ø¹Ø¯Ø¯ Ù„Ú©Ú¾ÛŒÚºÛ”' : 'Set kg per boree / pcs per carton on this product first.'); return; }
    setBusy(true);
    setMessage('');
    try {
      await client.post(`/api/products/${product.id}/stock`, { qty: qtyNum, convert, mode, note: note.trim() });
      refresh();
      onClose();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata stock-modal', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head' },
        h('div', null, h('p', { className: 'eyebrow' }, t('hStock')), h('h2', null, `${t('addStock')}: ${product.name}`))),
      message && h('div', { className: 'notice danger' }, message),
      h('div', { className: 'stock-now-line' },
        h('span', null, `${t('stockNow')}: `), h('strong', null, `${product.stock} ${unitLabel(product.unit)}`)),
      h('div', { className: 'edit-form' },
        h('div', { className: 'edit-form-row' },
          h('div', null,
            h('label', null, t('addStockQty')),
            h('input', { type: 'number', step: 'any', min: '0', value: qty, onChange: e => setQty(e.target.value), autoFocus: true })),
          h('div', null,
            h('label', null, LANG === 'ur' ? 'Ù¾ÛŒÚ© Ú©ÛŒ Ù‚Ø³Ù…' : 'Pack unit'),
            h('select', { value: convert, onChange: e => setConvert(e.target.value) },
              h('option', { value: 'none' }, unitLabel(product.unit)),
              Number(product.kgPerBoree) > 0 && h('option', { value: 'boree' }, `${t('inBoree')} (${product.kgPerBoree} ${LANG === 'ur' ? 'Ú©Ù„Ùˆ' : 'kg'})`),
              Number(product.pcsPerCarton) > 0 && h('option', { value: 'carton' }, `${t('inCarton')} (${product.pcsPerCarton})`))),
          h('div', null,
            h('label', null, LANG === 'ur' ? 'Ø·Ø±ÛŒÙ‚Û' : 'Mode'),
            h('select', { value: mode, onChange: e => setMode(e.target.value) },
              h('option', { value: 'add' }, t('addStock')),
              h('option', { value: 'set' }, t('setStockExact'))))),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('reasonOptional')), h('input', { value: note, onChange: e => setNote(e.target.value) }))),
        qtyNum > 0 && h('div', { className: 'stock-preview' },
          h('span', null, `${qtyNum} ${convert === 'boree' ? t('whBores') : convert === 'carton' ? 'carton' : unitLabel(product.unit)} Ã— ${factor} = `),
          h('strong', null, `${willAdd} ${unitLabel(product.unit)}`),
          h('span', { className: 'stock-preview-after' }, `${t('stockAfter')}: ${after} ${unitLabel(product.unit)}`)),
        h('div', { className: 'form-actions' },
          h('button', { className: 'primary', disabled: busy, onClick: save }, t('addStock')),
          h('button', { className: 'secondary', onClick: onClose }, t('close')))))),
    document.body);
}

function ReverseBillModal({ sale, customers, settings, client, refresh, onClose }) {
  const [lookup, setLookup] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const customer = (customers || []).find(item => item.id === sale.customerId);
  const canVoid = true;
  useEffect(() => {
    let stopped = false;
    client.get(`/api/sales/lookup?saleId=${encodeURIComponent(sale.id)}`)
      .then(payload => { if (!stopped) setLookup(payload); })
      .catch(err => { if (!stopped) setMessage(friendlyError(err)); });
    return () => { stopped = true; };
  }, [sale.id, client]);
  function setQty(item, value) {
    const max = Number(item.eligibleQty);
    let qty = Number(value || 0);
    if (qty > max) qty = max;
    if (qty < 0) qty = 0;
    setQuantities(old => ({ ...old, [item.productId || item.name]: qty }));
  }
  async function reverse(complete) {
    if (!lookup) return;
    const items = lookup.items
      .filter(item => Number(quantities[item.productId || item.name]) > 0)
      .map(item => ({ productId: item.productId, name: item.name, qty: Number(quantities[item.productId || item.name]) }));
    if (!complete && !items.length) { setMessage(t('reverseNoItems')); return; }
    const label = complete ? t('reverseWholeBill') : t('reverseSelectedItems');
    const detail = complete
      ? (LANG === 'ur' ? 'ØªÙ…Ø§Ù… Ø¨Ø§Ù‚ÛŒ Ù…Ù‚Ø¯Ø§Ø± Ø¯ÙˆØ¨Ø§Ø±Û Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚ¯ÛŒ Ø§ÙˆØ± Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù… ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”' : 'All remaining quantities will go back to stock and any udhar on this bill will be reduced.')
      : `${LANG === 'ur' ? 'Ø§Ø´ÛŒØ§Ø¡' : 'Products'}: ${items.map(item => `${item.name} x${item.qty}`).join(', ')}\n${LANG === 'ur' ? 'ÙˆØ§Ù¾Ø³ Ø¢ÛŒØ§ Ù…Ø§Ù„ Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚ¯Ø§Û”' : 'Returned stock goes back to inventory and udhar.'}`;
    if (!await askConfirm(label, `${detail}\n\n${LANG === 'ur' ? 'ÛŒÛ ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û”' : 'This cannot be undone.'}`)) return;
    setBusy(true);
    setMessage('');
    try {
      const record = await client.post('/api/returns', { saleId: lookup.sale.id, items: complete ? undefined : items, complete, reason });
      setMessage(LANG === 'ur'
        ? `${record.invoiceNo} ÙˆØ§Ù¾Ø³ ÛÙˆ Ú¯ÛŒØ§Û” Ø±Ù‚Ù… Ø±ÙˆÙ¾Û’ ${Number(record.total || 0).toLocaleString('en-PK')}Û” Ø§Ø³Ù¹Ø§Ú© Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”`
        : `${record.invoiceNo} reversed. Refund ${money(record.total)}. Stock and udhar updated.`);
      setQuantities({});
      setLookup(await client.get(`/api/sales/lookup?saleId=${encodeURIComponent(lookup.sale.id)}`));
      refresh();
    } catch (err) {
      if (isNetworkFailure(err)) {
        // The return is kept on this device and sent when the network is back. Stock and udhar are
        // only moved once the server applies it, so nothing is counted twice.
        queueAction('return', { saleId: lookup.sale.id, items: complete ? undefined : items, complete, reason });
        setQuantities({});
        setMessage(offlineSavedMessage(0, 'return'));
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  async function voidBill() {
    if (!lookup) return;
    if (!await askConfirm(t('voidBillConfirm'), t('voidBillDetail'))) return;
    setBusy(true);
    setMessage('');
    try {
      await client.post(`/api/sales/${lookup.sale.id}/void`, {});
      setMessage(t('voidBillSuccess'));
      setLookup(await client.get(`/api/sales/lookup?saleId=${encodeURIComponent(lookup.sale.id)}`));
      refresh();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  const selectedCount = lookup ? lookup.items.filter(item => Number(quantities[item.productId || item.name]) > 0).length : 0;
  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata reverse-modal', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head profile-head' },
        h('div', { className: 'profile-top' },
          h('div', { className: 'profile-title' },
            h('p', { className: 'eyebrow' }, t('reverseBillTitle')),
            h('h2', null, `${t('invoiceWord')} ${sale.invoiceNo}`),
            h('p', { className: 'subtitle' }, `${new Date(sale.createdAt).toLocaleString('en-PK')} - ${customer ? customer.name : (sale.customerNameAtBilling || sale.customerName || t('walkIn'))} - ${money(sale.total)}`))),
        h('span', { className: `badge ${sale.voided ? 'danger' : sale.paymentType === 'Credit' ? 'warning' : 'success'}` },
          sale.voided ? t('voided') : paymentMethodLabel(sale.paymentType))),
      h('p', { className: 'reverse-help' }, t('reverseBillHelp')),
      message && h('div', { className: 'notice' }, message),
      !lookup && !message && h('p', { className: 'empty-copy' }, t('loading')),
      lookup && h('div', { className: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, [t('hProduct'), t('hPurchased'), t('hAlreadyReturned'), t('hCanStillReturn'), t('hReturnNow')].map((label, index) => h('th', { key: index }, label)))),
        h('tbody', null, lookup.items.map(item => h('tr', { key: item.productId || item.name },
          h('td', null, h('strong', null, item.name)),
          h('td', null, `${item.qty} ${unitLabel(item.unit)}`),
          h('td', null, String(item.returnedQty)),
          h('td', null, h('strong', null, String(item.eligibleQty))),
          h('td', null, item.eligibleQty > 0
            ? h('input', { className: 'qty-input', type: 'number', min: '0', max: item.eligibleQty, step: isWeightUnit(item.unit) ? '0.25' : '1', value: quantities[item.productId || item.name] ?? '', onChange: e => setQty(item, e.target.value) })
            : h(Badge, { tone: 'neutral' }, t('fullyReturned'))))))),
      lookup && h('div', { className: 'reverse-actions' },
        h('input', { placeholder: t('reasonOptional'), value: reason, onChange: e => setReason(e.target.value), className: 'reverse-reason' }),
        h('button', { className: 'secondary', disabled: busy, onClick: () => printBillImage(lookupResultToBill(lookup), settings, lookup.customer, setMessage) }, LANG === 'ur' ? 'Ø¨Ù„ Ø¯ÛŒÚ©Ú¾ÛŒÚº' : 'View bill'),
        h('button', { className: 'secondary', disabled: busy || !selectedCount, onClick: () => reverse(false) },
          `${t('reverseSelectedItems')} (${selectedCount})`),
        h('button', { className: 'danger-btn', disabled: busy || lookup.items.every(item => item.eligibleQty <= 0), onClick: () => reverse(true) }, t('reverseWholeBill')),
        canVoid && h('button', { className: 'danger-btn', disabled: busy, onClick: voidBill }, t('voidBill')),
        h('button', { className: 'secondary', onClick: onClose }, t('close')))))),
    document.body);
}

function Dashboard({ data, go, client, refresh }) {
  const report = data.reports?.day || {};
  const stats = data.stats || {};
  const [lowQuery, setLowQuery] = useState('');
  const [lowLimit, setLowLimit] = useState(LOW_STOCK_PAGE);
  const [billQuery, setBillQuery] = useState('');
  const [billLimit, setBillLimit] = useState(BILLS_PAGE);
  const [reverseSale, setReverseSale] = useState(null);
  const [stockProduct, setStockProduct] = useState(null);
  const [stockMessage, setStockMessage] = useState('');

  // The daily figures, udhar totals and low-stock list all come from the server's own totals, and a
  // completed bill only patches the products, customers and sale list on screen. Without pulling
  // fresh data when the dashboard is actually opened, "sales today" kept showing the numbers from
  // before the last bill - walk-in bills included. Fetching here instead of after every sale keeps
  // the counter quick and still shows the true day so far.
  useEffect(() => {
    if (refresh) refresh();
  }, []);

  const allSales = data.sales || [];
  const billQ = billQuery.trim().toLowerCase();
  const filteredSales = billQ
    ? allSales.filter(sale => {
      const name = ((data.customers || []).find(item => item.id === sale.customerId) || {}).name || '';
      return `${sale.invoiceNo || ''} ${name} ${sale.paymentType || ''}`.toLowerCase().includes(billQ);
    })
    : allSales;
  const recentSales = filteredSales.slice(0, billLimit);

  const lowQ = lowQuery.trim().toLowerCase();
  const allLow = data.lowStock || [];
  const filteredLow = lowQ
    ? allLow.filter(product => `${product.name} ${product.sku || ''} ${product.category || ''}`.toLowerCase().includes(lowQ))
    : allLow;
  const lowItems = filteredLow.slice(0, lowLimit);

  const lowStockTotal = allLow.reduce((sum, product) => sum + Number(product.stock || 0), 0);
  const totalProducts = stats.totalProducts !== undefined ? stats.totalProducts : (data.products || []).length;

  return h('div', { className: 'page dashboard' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('liveStoreOverview')), h('h1', null, t('nav_dashboard')), h('p', { className: 'subtitle' }, t('dashSubtitle'))), h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('button', { className: 'primary', onClick: () => go('pos') }, t('newSale')), h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/reports/export.csv', 'sales-report.csv') }, 'Export CSV'))),
    h('section', { className: 'metrics' },
      h(Metric, { title: t('netSalesToday'), value: money(report.netSales), note: `${report.salesCount || 0} ${t('invoicesCount')}`, sub: (report.refunds || 0) > 0 ? `${t('refundsNote')} ${money(report.refunds)}` : '' }),
      h(Metric, { title: t('totalProductsLabel'), value: totalProducts, note: `${stats.lowStockCount !== undefined ? stats.lowStockCount : allLow.length} ${t('lowBadge')} Â· ${stats.warehouseItems || 0} ${t('nav_warehouse')}` }),
      h(Metric, { title: t('totalUdharLabel'), value: money(stats.totalUdhar || 0), note: `${stats.udharCustomers || 0} ${t('udharCustomersLabel')}`, tone: (stats.totalUdhar || 0) > 0 ? 'warn' : '' }),
      h(Metric, { title: t('lowStockItems'), value: allLow.length, note: `${lowStockTotal} ${t('hStock').toLowerCase()} ${t('remainingReorder')}` })),
    h('section', { className: 'metrics metrics-sub' },
      h(Metric, { title: t('grossProfit'), value: money(report.grossProfit), note: t('grossProfitNote') }),
      h(Metric, { title: t('cashCollectedLabel'), value: money(report.cashSales || 0), note: `${report.cashCount || 0} ${t('billWord')} Â· ${t('netSalesNote')}` }),
      h(Metric, { title: t('creditSales'), value: money(report.creditSales), note: `${report.creditCount || 0} ${t('billWord')} Â· ${t('todayCreditNote')}` }),
      h(Metric, { title: t('todayBillsLabel'), value: report.salesCount || 0, note: `${t('todayLabel')} Â· ${t('invoicesCount')}` })),
    stockMessage && h('div', { className: 'notice' }, stockMessage),
    h('section', { className: 'dashboard-grid' },
      h('article', { className: 'panel dash-invoices' },
        h('div', { className: 'panel-head' },
          h('div', null, h('h2', null, t('recentInvoices')), h('p', null, t('latestSales'))),
          h('label', { className: 'search dash-search' },
            h('input', { type: 'search', value: billQuery, onChange: e => { setBillQuery(e.target.value); setBillLimit(BILLS_PAGE); }, placeholder: t('searchBills') }))),
        h(SalesTable, { sales: recentSales, customers: data.customers, onReverse: setReverseSale }),
        recentSales.length < filteredSales.length
          ? h('button', { className: 'secondary load-more-btn', onClick: () => setBillLimit(n => n + BILLS_PAGE) }, `${t('loadMore')} (${filteredSales.length - recentSales.length})`)
          : null),
      h('article', { className: 'panel dash-lowstock' },
        h('div', { className: 'panel-head' },
          h('div', null, h('h2', null, t('lowStockAlert')), h('p', null, t('needsRestock'))),
          h('label', { className: 'search dash-search' },
            h('input', { type: 'search', value: lowQuery, onChange: e => { setLowQuery(e.target.value); setLowLimit(LOW_STOCK_PAGE); }, placeholder: t('searchLowStock') }))),
        filteredLow.length
          ? h('div', { className: 'low-stock-list' },
            lowItems.map(product => {
              const pack = stockPackLabel(product);
              return h('div', { className: 'stock-row low-stock-row', key: product.id },
                h('div', { className: 'low-stock-info' },
                  h('strong', null, product.name),
                  h('small', null, `${product.stock} ${unitLabel(product.unit)} ${t('remainingReorder')} ${product.reorderLevel}`),
                  pack.length ? h('small', { className: 'low-stock-pack' }, pack.join(' Â· ')) : null),
                h('div', { className: 'low-stock-actions' },
                  h(Badge, { tone: 'danger' }, t('lowBadge')),
                  h('button', { className: 'secondary small low-stock-add', title: t('addStock'), onClick: () => { setStockMessage(''); setStockProduct(product); } }, `+ ${t('addStock')}`)));
            }))
          : h('p', { className: 'empty-copy' }, lowQ ? t('noMatchingProducts') : t('noLowStock')),
        filteredLow.length > lowItems.length
          ? h('button', { className: 'secondary load-more-btn', onClick: () => setLowLimit(n => n + LOW_STOCK_PAGE) }, `${t('loadMore')} (${filteredLow.length - lowItems.length})`)
          : null,
        filteredLow.length > 0 && h('small', { className: 'muted low-stock-count' }, `${t('showingCount')} ${lowItems.length} / ${filteredLow.length}`))),
      reverseSale && h(ReverseBillModal, { sale: reverseSale, customers: data.customers, settings: data.settings, client, refresh, onClose: () => setReverseSale(null) }),
    stockProduct && h(StockAddModal, {
      product: stockProduct,
      client,
      refresh,
      onClose: () => { setStockMessage(t('addStockDone')); setStockProduct(null); }
    }));
}

function SalesTable({ sales, customers, onReverse }) {
  return h('div', { className: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, [t('thInvoice'), t('thCustomer'), t('thPayment'), t('thDate'), t('thTotal'), t('thStatus'), ''].map((label, index) => h('th', { key: index }, label)))),
    h('tbody', null, sales.length ? sales.map(sale => {
      const customer = customers.find(item => item.id === sale.customerId);
      return h('tr', { key: sale.id },
        h('td', null, h('strong', null, sale.invoiceNo)),
        h('td', null, customer?.name || sale.customerNameAtBilling || sale.customerName || t('walkIn')),
        h('td', null, h(Badge, { tone: sale.paymentType === 'Credit' ? 'warning' : 'success' }, paymentMethodLabel(sale.paymentType))),
        h('td', null, new Date(sale.createdAt).toLocaleString()),
        h('td', null, h('strong', null, money(sale.total))),
        h('td', null, sale.voided ? h(Badge, { tone: 'danger' }, t('voided'))
          : sale.returnStatus === 'full' ? h(Badge, { tone: 'danger' }, t('billReversedBadge'))
          : sale.returnStatus === 'partial' ? h(Badge, { tone: 'warning' }, t('hAlreadyReturned'))
          : h(Badge, { tone: 'success' }, t('posted'))),
        h('td', { className: 'row-actions' }, onReverse && !sale.voided
          ? h('button', { className: 'secondary small reverse-btn', onClick: () => onReverse(sale) }, t('reverseItems'))
          : null));
    }) : h('tr', null, h('td', { colSpan: 7 }, t('noSalesYet'))))));
}

function round3(value) { return Math.round((Number(value) || 0) * 1000) / 1000; }
const EMPTY_DELIVERY = () => ({ deliverTo: '', deliverAddress: '', transport: '', trNo: '', cases: '', freight: '', deliveryDate: '', orderTaker: '', salesPerson: '', packedBy: '', preparedBy: '', checkedBy: '' });
const DELIVERY_FIELDS = [
  ['deliverTo', 'deliverTo'], ['deliverAddress', 'deliverAddress'], ['transport', 'transport'],
  ['trNo', 'trNo'], ['cases', 'noCases'], ['freight', 'freightCharges'], ['deliveryDate', 'deliveryDate'],
  ['orderTaker', 'orderTaker'], ['salesPerson', 'salesPerson'], ['packedBy', 'packedBy'],
  ['preparedBy', 'preparedBy'], ['checkedBy', 'checkedBy']
];
const DELIVERY_LABELS = { deliverTo: 'deliverTo', deliverAddress: 'deliverAddress', transport: 'transport', trNo: 'trNo', cases: 'noCases', freight: 'freightCharges', deliveryDate: 'deliveryDate', orderTaker: 'orderTaker', salesPerson: 'salesPerson', packedBy: 'packedBy', preparedBy: 'preparedBy', checkedBy: 'checkedBy' };
const paymentMethodLabel = type => ({ Cash: 'cash', Card: 'card', Credit: 'udhaarPayment', Partial: 'partialPayment' }[type] ? t({ Cash: 'cash', Card: 'card', Credit: 'udhaarPayment', Partial: 'partialPayment' }[type]) : type);

const waNumber = phone => {
  if (!phone) return '';
  const digits = String(phone).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('92') && digits.length === 12 && !digits.startsWith('920')) return digits;
  if (digits.startsWith('0') && digits.length === 11) return '92' + digits.slice(1);
  return digits;
};
const waLink = (phone, text) => {
  const number = waNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text || '')}` : null;
};

// --- Bill as a picture for WhatsApp --------------------------------------------------
// The bill used to go as a long block of text. It is now drawn on a canvas and shared as an image,
// so the customer receives the same bill the printer produced. Drawing it here rather than
// screenshotting the page keeps the result identical on every phone and needs no extra library, so
// it also works with no internet.
const BILL_WIDTH = 720;
const BILL_PAD = 34;

// Shortens a line so it cannot run into the column beside it. The amount is always kept.
function ellipsize(ctx, text, maxWidth) {
  const value = String(text == null ? '' : text);
  if (ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && ctx.measureText(cut + '...').width > maxWidth) cut = cut.slice(0, -1);
  return cut.trimEnd() + '...';
}

function drawBillImage(sale, settings, customer, labels, options) {
  const t = key => (labels && labels[key] != null ? labels[key] : key);
  const storeName = (settings && settings.storeName) || 'Faislabadi General Store';
  const storePhone = (settings && settings.phone) || '';
  const storeAddress = (settings && settings.address) || '';
  const saleDate = new Date(sale.createdAt || Date.now());
  const dateStr = saleDate.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  const timeStr = saleDate.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
  // Every bill that reaches WhatsApp goes through here - the live cart, a completed receipt and a khata
  // row alike - so the grand total is worked out once and falls back through the other names a bill can
  // arrive under. That way no image can ever be sent with "Total: Rs 0" just because the shape it came in
  // called the figure something else.
  const grandTotalSource = [sale.total, sale.amount, sale.subtotal]
    .find(value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)));
  const grandTotal = grandTotalSource === undefined ? 0 : Number(grandTotalSource);
  const subtotalSource = [Number(sale.subtotal), grandTotal].find(value => Number.isFinite(value) && value > 0);
  const subtotal = subtotalSource === undefined ? grandTotal : subtotalSource;
  const isCredit = sale.paymentType === 'Credit';
  const isPartial = isCredit && Number(sale.paidAmount) > 0 && Number(sale.paidAmount) < grandTotal;
  const methodLabel = isPartial ? t('partialPayment') : isCredit ? t('udhaarPayment') : sale.paymentType === 'Card' ? t('card') : t('cash');
  const due = Math.max(0, grandTotal - Number(sale.paidAmount || 0));
  const handed = Math.max(Number(sale.paidAmount || 0), Number(sale.receivedAmount) || 0);
  const change = !isCredit ? Math.max(0, handed - grandTotal) : 0;
  const delivery = sale.delivery && typeof sale.delivery === 'object' ? sale.delivery : null;
  const baseBalance = Number.isFinite(Number(sale.previousBalance)) ? Number(sale.previousBalance) : Number(customer && customer.balance) || 0;
  const items = (sale.items || []).map(item => ({
    name: item.name,
    qty: Number(item.qty) || 0,
    unit: unitLabel(item.unit),
    price: Number(item.price) || 0,
    line: (Number(item.price) || 0) * (Number(item.qty) || 0)
  }));

  const meta = [
    [t('invoiceWord'), sale.invoiceNo || t('pendingInvoice')],
    [t('dateLabel'), dateStr],
    [t('hPaymentTime'), timeStr],
    [t('cashierLabel'), billCashierName(sale)],
    [t('customerLabel'), (sale.customerNameAtBilling || sale.customerName) || (customer && customer.name) || t('walkIn')],
    [t('paymentLabel'), methodLabel]
  ];
  if (sale.reference) meta.push([t('referenceLabel'), sale.reference]);
  if (sale.offlineDraft) meta.push(['Status', 'OFFLINE - WILL SYNC']);

  const totals = [[t('subtotal'), money(subtotal)]];
  if (Number(sale.discount) > 0) totals.push([t('discount'), '- ' + money(sale.discount)]);
  if (Number(sale.additionalDiscount) > 0) totals.push([t('additionalDiscount'), '- ' + money(sale.additionalDiscount)]);
  if (Number(sale.tax) > 0) totals.push([t('taxWord') + ' (' + (settings && settings.taxRate ? (settings.taxRate * 100).toFixed(0) : '18') + '%)', money(sale.tax)]);
  totals.push([t('grandTotalLabel'), money(grandTotal)]);
  if (handed > 0) totals.push([t('amountReceived'), money(handed)]);
  if (change > 0) totals.push([t('changeLabel'), money(change)]);
  totals.push([t('paidLabel'), money(accountPayment)]);

  // The customer's khata movement, spelled out as the shop reads it: what was already owed, what this
  // bill added (or, for a payment, what was received), and what is left to pay. A plain cash bill for
  // a walk-in has no account behind it, so this block stays off those bills instead of printing zeros.
  const accountPurchase = sale.paymentOnly ? 0 : grandTotal;
  const accountPayment = Number(sale.paidAmount || 0);
  const accountFinal = Number.isFinite(Number(sale.finalBalance)) ? Number(sale.finalBalance) : baseBalance + accountPurchase - accountPayment;
  const showAccount = sale.paymentOnly || baseBalance > 0 || due > 0;

  // Printing uses its own scale and a two-line item row so the same bill is legible on a 58mm roll
  // without squeezing the price columns off the right edge. The WhatsApp picture keeps its original
  // layout, so sharing is unchanged.
  const printMode = !!(options && options.print);
  const printPaper = String((options && options.paper) || '80');
  const printScale = printMode ? (printPaper === '58' ? 2.45 : printPaper === 'a4' ? 1.1 : 2) : 1;
  const sizeOf = value => Math.max(1, Math.round((Number(value) || 17) * printScale));
  const stepOf = value => Math.max(1, Math.round((Number(value) || 20) * printScale));
  const pad = printMode ? 30 : BILL_PAD;
  const topPad = printMode ? 80 : BILL_PAD;
  const ink = colour => (printMode ? '#000' : (colour || '#111'));

  // Measured in two passes: lay the bill out on a throwaway canvas to learn its height, then draw
  // it for real on a canvas of exactly that size. No guessing, so nothing is ever cut off.
  const measure = document.createElement('canvas').getContext('2d');
  const canvas = document.createElement('canvas');
  canvas.width = BILL_WIDTH;
  const build = ctx => {
    let y = topPad;
    // Every line on a printed bill is bold, as requested for the thermal printer.
    const fontFor = (size, weight) => `${printMode ? '700' : (weight || '400')} ${sizeOf(size || 17)}px "Segoe UI", system-ui, sans-serif`;
    // `align` is passed in because every helper below needs to right-align against a column edge,
    // and the canvas keeps whatever align it was last given.
    const text = (value, size, weight, colour, indent = 0, align = 'left') => {
      ctx.font = fontFor(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(value == null ? '' : value), pad + indent, y);
    };
    const rightMargin = BILL_WIDTH - pad * 2;
    const centred = (value, size, weight, colour) => {
      ctx.font = fontFor(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(value == null ? '' : value), BILL_WIDTH / 2, y);
      ctx.textAlign = 'left';
    };
    // Centred text that is wider than the paper is split into several lines instead of running off
    // the edge, and each line steps down the page so the lines cannot sit on top of one another.
    const centredLines = (value, size, weight, colour, lineStep) => {
      const step = stepOf(lineStep || Math.round((size || 17) * 1.45));
      ctx.font = fontFor(size, weight);
      const maxWidth = rightMargin;
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > maxWidth) {
            lines.push(current);
            current = word;
          } else {
            current = next;
          }
        }
        lines.push(current);
      }
      for (const line of lines) {
        if (line) centred(line, size, weight, colour);
        y += step;
      }
    };
    // A long product name wraps in print mode rather than being cut off or covering the amount.
    const wrapped = (value, size, weight, colour, indent, maxWidth) => {
      const step = stepOf(Math.round((size || 17) * 1.5));
      ctx.font = fontFor(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = 'left';
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > maxWidth) {
            lines.push(current);
            current = word;
          } else {
            current = next;
          }
        }
        if (current) lines.push(current);
      }
      for (let index = 0; index < lines.length; index += 1) {
        ctx.fillText(lines[index], pad + (indent || 0), y);
        if (index < lines.length - 1) y += step;
      }
      ctx.textAlign = 'left';
    };
    // Footer and long values wrap inside the paper instead of running past either edge.
    const centredWrapped = (value, size, weight, colour) => {
      const step = stepOf(Math.round((size || 17) * 1.45));
      ctx.font = fontFor(size, weight);
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > rightMargin) {
            lines.push(current);
            current = word;
          } else {
            current = next;
          }
        }
        if (current) lines.push(current);
      }
      for (let index = 0; index < lines.length; index += 1) {
        if (lines[index]) centred(lines[index], size, weight, colour);
        if (index < lines.length - 1) y += step;
      }
    };
    const rightWrapped = (value, size, weight, colour) => {
      const step = stepOf(Math.round((size || 17) * 1.5));
      ctx.font = fontFor(size, weight);
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > rightMargin) {
            lines.push(current);
            current = word;
          } else {
            current = next;
          }
        }
        if (current) lines.push(current);
      }
      // Hard-break a single unbroken value (a long reference number) that is wider than the paper.
      const fitted = [];
      for (const line of lines) {
        if (ctx.measureText(line).width <= rightMargin) { fitted.push(line); continue; }
        let chunk = '';
        for (const character of line) {
          const next = chunk + character;
          if (chunk && ctx.measureText(next).width > rightMargin) { fitted.push(chunk); chunk = character; }
          else chunk = next;
        }
        if (chunk) fitted.push(chunk);
      }
      for (let index = 0; index < fitted.length; index += 1) {
        if (fitted[index]) text(fitted[index], size, weight, colour, rightMargin, 'right');
        if (index < fitted.length - 1) y += step;
      }
    };
    const divider = () => {
      ctx.strokeStyle = printMode ? '#000' : '#d8d8d8';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pad, Math.round(y) + 0.5);
      ctx.lineTo(BILL_WIDTH - pad, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      y += stepOf(18);
    };
    const pair = (left, right, size, weight, colour) => {
      y += stepOf(size || 20);
      ctx.font = fontFor(size, weight);
      const leftText = String(left == null ? '' : left);
      const rightText = String(right == null ? '' : right);
      // A long value (a customer name, a reference note) drops to the next line in print mode
      // instead of overlapping its label, and wraps further if it is wider than the paper.
      const leftWidth = ctx.measureText(leftText).width;
      const rightWidth = ctx.measureText(rightText).width;
      if (printMode && leftText && leftWidth + rightWidth + 20 > rightMargin) {
        text(leftText, size, weight, colour);
        y += stepOf(Math.round((size || 17) * 1.15));
        rightWrapped(rightText, size, weight, colour);
      } else if (printMode && rightWidth > rightMargin) {
        rightWrapped(rightText, size, weight, colour);
      } else {
        text(leftText, size, weight, colour);
        text(rightText, size, weight, colour, rightMargin, 'right');
      }
    };
    const leftRight = (left, right, size, weight, colour) => {
      ctx.font = fontFor(size, weight);
      const rightText = String(right == null ? '' : right);
      const maxLeft = Math.max(40, rightMargin - ctx.measureText(rightText).width - 12);
      text(ellipsize(ctx, left, maxLeft), size, weight, colour);
      text(rightText, size, weight, colour, rightMargin, 'right');
    };

    // Header
    centredLines(storeName, 27, '700', '#111', 34);
    if (storeAddress) centredLines(storeAddress, 15, '400', '#444', 21);
    if (storePhone) centredLines(storePhone, 15, '400', '#444', 21);
    y += stepOf(12);
    divider();

    // Meta
    for (const [left, right] of meta) pair(left, right, 18, '400', '#111');
    y += stepOf(6);
    divider();

    // Item columns
    const nameX = pad;
    const qtyX = pad + 330;
    const priceX = pad + 430;
    const totalX = BILL_WIDTH - pad;
    y += stepOf(20);
    if (printMode) {
      // A thermal slip has no room for four narrow columns at a readable size, so each product gets
      // its own name line and a second line for quantity, rate and amount. Nothing is truncated.
      text(t('hProduct'), 15, '700', '#111');
      y += stepOf(4);
      divider();
      items.forEach((item, itemIndex) => {
        y += stepOf(18);
        wrapped(`${itemIndex + 1}. ${item.name}`, 17, '600', '#111', 0, rightMargin);
        y += stepOf(18);
        if (sale.summaryOnly) {
          if (item.qty) text(`${item.qty} ${item.unit}`.trim(), 17, '400', '#111', rightMargin, 'right');
        } else {
          leftRight(`${item.qty} ${item.unit} x ${moneyRate(item.price)}`, moneyRate(item.line), 15, '400', '#111');
        }
        y += stepOf(8);
      });
    } else if (sale.summaryOnly) {
      // A khata entry only knows the bill as one figure, so no per-line rate or line total is invented
      // here - the products are listed and the real total comes from the totals block below.
      text(t('hProduct'), 15, '700', '#333');
      y += 4;
      divider();
      items.forEach((item, itemIndex) => {
        const label = `${itemIndex + 1}. ${item.name}`;
        y += 24;
        text(ellipsize(ctx, label, 470), 17, '400');
        if (item.qty) {
          text(`${item.qty} ${item.unit}`.trim(), 17, '400', '#333', totalX - nameX, 'right');
        }
        if (ctx.measureText(label).width > 470) y += 21;
      });
    } else {
      text(t('hProduct'), 15, '700', '#333');
      text(t('qtyShort'), 15, '700', '#333', qtyX - nameX, 'right');
      text(t('rateLabel'), 15, '700', '#333', priceX - nameX, 'right');
      text(t('totalWord'), 15, '700', '#333', totalX - nameX, 'right');
      y += 4;
      divider();
      items.forEach((item, itemIndex) => {
        const label = `${itemIndex + 1}. ${item.name}`;
        y += 24;
        text(ellipsize(ctx, label, 320), 17, '400');
        text(`${item.qty} ${item.unit}`, 17, '400', '#333', qtyX - nameX, 'right');
        text(moneyRate(item.price), 17, '400', '#333', priceX - nameX, 'right');
        text(moneyRate(item.line), 17, '600', '#111', totalX - nameX, 'right');
        // A long name is given its own line rather than being squeezed into the columns.
        if (ctx.measureText(label).width > 320) y += 21;
      });
    }
    y += stepOf(8);
    divider();

    // Totals
    const printBalanceOrder = printMode && showAccount;
    for (const [left, right] of totals) {
      if (printBalanceOrder && left === t('grandTotalLabel')) continue;
      pair(left, right, printMode && left === t('grandTotalLabel') ? 20 : 18, left === t('grandTotalLabel') ? '700' : '400');
    }
    y += stepOf(6);
    divider();

    // Account movement: previous balance -> this purchase / this payment -> final outstanding.
    if (showAccount) {
      if (baseBalance > 0) pair(printMode ? t('oldBalance') : t('remainingUdhar'), money(baseBalance), 17, '400', '#333');
      if (baseBalance === 0) pair(t('clearStatus'), t('clearBadge'), 17, '400', '#333');
      if (accountPayment > 0) pair(t('paymentReceived'), '- ' + money(accountPayment), 17, '400', '#333');
      y += stepOf(6);
      divider();
      pair(t('newBalance'), money(accountFinal), 19, '700');
      y += stepOf(6);
      divider();
      if (printBalanceOrder) {
        pair(t('grandTotalLabel'), money(grandTotal), 20, '700');
        y += stepOf(6);
        divider();
      }
    }

    // Delivery
    if (delivery && DELIVERY_FIELDS.some(([key]) => delivery[key])) {
      pair(t('deliveryInfo'), '', 18, '700', '#333');
      for (const [key, labelKey] of DELIVERY_FIELDS) {
        if (delivery[key]) pair(t(labelKey), delivery[key], 17, '400', '#333');
      }
      y += stepOf(6);
      divider();
    }

    // Footer, same wording as the printed bill
    const footerLine = (value, size, weight, colour) => {
      if (printMode) centredWrapped(value, size, weight, colour);
      else centred(value, size, weight, colour);
    };
    y += stepOf(22);
    footerLine('Thank you for shopping with us!', 17, '400');
    y += stepOf(24);
    footerLine('Goods once sold will not be exchanged or returned', 15, '400', '#444');
    y += stepOf(30);
    footerLine('Designed and Developed By', 14, '400', '#777');
    y += stepOf(20);
    footerLine('Sohaib Ali', 16, '700', '#333');
    y += stepOf(20);
    footerLine('Mobile No: 03716055841', 14, '400', '#777');
    y += pad;
    return y;
  };

  const height = build(measure);
  canvas.height = Math.max(320, Math.ceil(height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  build(ctx);
  return canvas;
}

// The rows that still make up what the customer owes: a credit bill or a hand-typed udhar that has not
// been settled, with anything already handed over at billing taken off. Payment rows, voided rows and
// bills cleared in full are left out, so a statement can never add back money that was already paid.
function outstandingUdhar(entries) {
  return (entries || [])
    .filter(entry => entry && !entry.voided && entry.type !== 'payment')
    .map(entry => {
      const owed = entry.type === 'sale'
        ? Number(entry.udharAdded != null ? entry.udharAdded : (Number(entry.amount) || 0) - (Number(entry.paidAtBilling) || 0))
        : Number(entry.amount) || 0;
      return { entry, owed };
    })
    .filter(row => row.owed > 0);
}

// Payments the customer has already handed over in this stretch of the khata, so the statement can
// mention them. A payment taken at billing rides on the bill's own row already, so it is left out here
// to keep the same rupees from reading twice. Listing these never changes what is still owed.
function paidUdhar(entries) {
  return (entries || [])
    .filter(entry => entry && !entry.voided && entry.type === 'payment' && !entry.paidAtBilling)
    .map(entry => ({ entry, paid: Number(entry.amount) || 0 }))
    .filter(row => row.paid > 0);
}

function productSearchText(product) {
  return `${product.name || ''} ${product.sku || ''} ${product.barcode || ''} ${product.category || ''} ${product.nameUrdu || ''} ${product.urduName || ''}`.toLowerCase();
}

function productWordMatch(products, rawTerm) {
  const term = String(rawTerm || '').trim().toLowerCase();
  if (!term) return null;
  const words = term.split(/\s+/);
  const scored = (products || []).map(product => {
    const name = String(product.name || '');
    const lowerName = name.toLowerCase();
    const searchText = [name, product.nameUrdu, product.urduName, product.sku, product.barcode, product.category]
      .map(value => String(value || '').toLowerCase())
      .join(' ');
    const searchWords = searchText.split(/[\s/_-]+/).filter(Boolean);
    let score = lowerName === term ? 12 : 0;
    for (const word of words) {
      if (searchWords.includes(word)) score += 4;
      else if (searchWords.some(item => item.startsWith(word))) score += 3;
      else if (searchText.includes(word)) score += 1;
      else return null;
    }
    if (lowerName.startsWith(term)) score += 2;
    return { product, score, name };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  if (!scored.length || scored[0].score < 3) return null;
  return scored[0].product;
}

function monthStatementTotals(allEntries, monthKey, clearedAt, anchorBalance) {
  const [year, month] = monthKey.split('-').map(Number);
  const monthStart = new Date(year, month - 1, 1).getTime();
  const clearedMs = clearedAt ? new Date(clearedAt).getTime() : null;
  const keyOf = entry => toDateInputValue(entry.at || entry.createdAt || 0).slice(0, 7);
  const atOf = entry => new Date(entry.at || entry.createdAt || 0).getTime();
  const ordered = (allEntries || [])
    .filter(entry => entry && !entry.voided && Number.isFinite(atOf(entry)))
    .slice()
    .sort((a, b) => atOf(a) - atOf(b));
  const monthEntries = ordered.filter(entry => keyOf(entry) === monthKey);
  const before = ordered.filter(entry => atOf(entry) < monthStart && (clearedMs == null || atOf(entry) > clearedMs));
  const creditDelta = entry => {
    if (entry.type === 'payment') return 0;
    if (entry.type === 'sale') return Math.max(0, Number(entry.udharAdded != null ? entry.udharAdded : (Number(entry.amount) || 0) - (Number(entry.paidAtBilling) || 0)));
    return Math.max(0, Number(entry.amount) || 0);
  };
  const paidDelta = entry => entry.type === 'payment' && !entry.paidAtBilling ? Math.max(0, Number(entry.amount) || 0) : 0;
  let carriedIn = round3(before.reduce((sum, entry) => sum + creditDelta(entry) - paidDelta(entry), 0));
  const monthCredit = round3(monthEntries.reduce((sum, entry) => sum + creditDelta(entry), 0));
  const monthPaid = round3(monthEntries.reduce((sum, entry) => sum + paidDelta(entry), 0));
  let closing = round3(Math.max(0, carriedIn + monthCredit - monthPaid));
  if (anchorBalance != null && Number.isFinite(Number(anchorBalance))) {
    closing = round3(Math.max(0, Number(anchorBalance)));
    carriedIn = round3(Math.max(0, closing - monthCredit + monthPaid));
  }
  return { entries: monthEntries.slice().reverse(), carriedIn, monthCredit, monthPaid, closing, monthLabel: new Date(year, month - 1, 1).toLocaleDateString('en-PK', { month: 'long', year: 'numeric' }) };
}

// One plain line describing a single udhar row: what was taken and, for a bill, its number. Used by both
// the statement picture and its written caption so the two always say the same thing.
function udharRowDescription(entry, ur) {
  if (entry.type === 'sale') {
    const parts = [];
    if (entry.invoiceNo) parts.push(plain(entry.invoiceNo));
    if (entry.products) parts.push(plain(entry.products));
    return parts.length ? parts.join(' - ') : (ur ? 'Ø§ÙØ¯Ú¾Ø§Ø± Ø¨Ù„' : 'Credit bill');
  }
  const base = plain(entry.note) || (ur ? 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±' : 'New udhar');
  return entry.reference ? `${base} (${plain(entry.reference)})` : base;
}

// The customer's whole khata on one picture: every udhar still owed, oldest first, and the one figure
// that matters - what is left to pay. Cleared money is not on the list, so the customer is never asked
// for a rupee they have already settled. Drawn the same two-pass way as the bill so nothing is cut off.
function drawKhataStatementImage(customer, entries, balance, settings, options) {
  const ur = LANG === 'ur';
  const storeName = (settings && settings.storeName) || 'Faislabadi General Store';
  const storePhone = (settings && settings.phone) || '';
  const storeAddress = (settings && settings.address) || '';
  const remaining = Math.max(0, Number(balance) || 0);
  const owed = outstandingUdhar(entries);
  const paid = paidUdhar(entries);
  const totalPaid = round3(paid.reduce((sum, row) => sum + row.paid, 0));
  const customerName = (customer && customer.name) || '';
  const customerPhone = (customer && customer.phone) || '';
  const customerId = (customer && customer.id) || '';
  const today = new Date().toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  const rowDate = at => {
    const d = new Date(at);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const printMode = !!(options && options.print);
  const printPaper = String((options && options.paper) || '80');
  const printScale = printMode ? (printPaper === '58' ? 2.45 : printPaper === 'a4' ? 1.1 : 2) : 1;
  const sizeOf = value => Math.max(1, Math.round((Number(value) || 17) * printScale));
  const stepOf = value => Math.max(1, Math.round((Number(value) || 20) * printScale));
  const pad = printMode ? 30 : BILL_PAD;
  const topPad = printMode ? 80 : BILL_PAD;
  const ink = colour => (printMode ? '#000' : (colour || '#111'));
  const monthLabel = (options && options.monthLabel) || '';
  const carriedIn = (options && options.carriedIn != null) ? Number(options.carriedIn) : 0;
  const monthCredit = (options && options.monthCredit != null) ? Number(options.monthCredit) : 0;
  const monthPaid = (options && options.monthPaid != null) ? Number(options.monthPaid) : 0;
  const isMonthPrint = !!monthLabel;
  const periodKey = (options && options.periodMonth) || toDateInputValue(new Date()).slice(0, 7);
  const keyOf = entry => toDateInputValue(entry.at || entry.createdAt || 0).slice(0, 7);
  const creditDelta = entry => {
    if (entry.type === 'payment') return 0;
    if (entry.type === 'sale') return Math.max(0, Number(entry.udharAdded != null ? entry.udharAdded : (Number(entry.amount) || 0) - (Number(entry.paidAtBilling) || 0)));
    return Math.max(0, Number(entry.amount) || 0);
  };
  const paidDelta = entry => entry.type === 'payment' && !entry.paidAtBilling ? Math.max(0, Number(entry.amount) || 0) : 0;
  const beforePeriod = (entries || []).filter(entry => entry && !entry.voided && keyOf(entry) < periodKey);
  const inPeriod = (entries || []).filter(entry => entry && !entry.voided && keyOf(entry) === periodKey);
  const oldUdhar = isMonthPrint ? carriedIn : round3(Math.max(0, beforePeriod.reduce((sum, entry) => sum + creditDelta(entry) - paidDelta(entry), 0)));
  const newUdhar = isMonthPrint ? monthCredit : round3(inPeriod.reduce((sum, entry) => sum + creditDelta(entry), 0));
    const L = {
    title: ur ? 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛ' : 'UDHAR KHATA',
    customer: ur ? 'Ú¯Ø§ÛÚ©' : 'Customer',
    mobile: ur ? 'Ù…ÙˆØ¨Ø§Ø¦Ù„' : 'Mobile',
    custId: ur ? 'Ú¯Ø§ÛÚ© Ù†Ù…Ø¨Ø±' : 'Customer ID',
    date: ur ? 'ØªØ§Ø±ÛŒØ®' : 'Date',
    section: ur ? 'Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± (ØªÙØµÛŒÙ„)' : 'OUTSTANDING UDHAR',
    paidSection: ur ? 'ÙˆØµÙˆÙ„ Ø´Ø¯Û Ø±Ù‚ÙˆÙ…' : 'PAYMENTS RECEIVED',
    colDate: ur ? 'ØªØ§Ø±ÛŒØ®' : 'Date',
    colAmount: ur ? 'Ø±Ù‚Ù…' : 'Amount',
    oldUdhar: ur ? 'Ù¾Ø±Ø§Ù†Ø§ Ø§ÙØ¯Ú¾Ø§Ø±' : 'OLD UDHAR',
    newUdhar: ur ? 'Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±' : 'NEW UDHAR',
    totalUdhar: ur ? 'Ú©Ù„ Ø§ÙØ¯Ú¾Ø§Ø±' : 'TOTAL UDHAR',
    totalPaid: ur ? 'Ú©Ù„ ÙˆØµÙˆÙ„ Ø´Ø¯Û' : 'TOTAL PAID',
    total: ur ? 'Ú©Ù„ Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø±' : 'TOTAL',
    none: ur ? 'Ú©ÙˆØ¦ÛŒ Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± Ù†ÛÛŒÚº' : 'No udhar pending',
    thanks: ur ? 'Ø´Ú©Ø±ÛŒÛ! Ø¯ÙˆØ¨Ø§Ø±Û ØªØ´Ø±ÛŒÙ Ù„Ø§Ø¦ÛŒÚºÛ”' : 'Thank you! Please visit again.',
    monthLabel: ur ? 'Ù…Ø§Û' : 'MONTH'
  };
  const measure = document.createElement('canvas').getContext('2d');
  const canvas = document.createElement('canvas');
  canvas.width = BILL_WIDTH;
  const build = ctx => {
    let y = topPad;
    // Every line on a printed statement is bold, as requested for the thermal printer.
    const font = (size, weight) => `${printMode ? '700' : (weight || '400')} ${sizeOf(size || 17)}px "Segoe UI", system-ui, sans-serif`;
    const text = (value, size, weight, colour, indent, align) => {
      ctx.font = font(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = align || 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(value == null ? '' : value), pad + (indent || 0), y);
      ctx.textAlign = 'left';
    };
    const rightEdge = BILL_WIDTH - pad;
    const rhs = (value, size, weight, colour) => {
      ctx.font = font(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(value == null ? '' : value), rightEdge, y);
      ctx.textAlign = 'left';
    };
    const centred = (value, size, weight, colour) => {
      ctx.font = font(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(value == null ? '' : value), BILL_WIDTH / 2, y);
      ctx.textAlign = 'left';
    };
    const wrap = (value, size, weight, colour, indent, maxWidth, step, align) => {
      const lineStep = stepOf(step || Math.round((size || 17) * 1.4));
      ctx.font = font(size, weight);
      ctx.fillStyle = ink(colour);
      ctx.textAlign = align || 'left';
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > maxWidth) { lines.push(current); current = word; }
          else current = next;
        }
        lines.push(current);
      }
      for (const line of lines) {
        if (line) {
          if (align === 'center') ctx.fillText(line, BILL_WIDTH / 2, y);
          else ctx.fillText(line, pad + (indent || 0), y);
        }
        y += lineStep;
      }
      ctx.textAlign = 'left';
    };
    const rightWrapped = (value, size, weight, colour) => {
      const lineStep = stepOf(Math.round((size || 17) * 1.5));
      ctx.font = font(size, weight);
      const lines = [];
      for (const paragraph of String(value == null ? '' : value).split('\n')) {
        let current = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = current ? current + ' ' + word : word;
          if (current && ctx.measureText(next).width > rightEdge - pad) { lines.push(current); current = word; }
          else current = next;
        }
        if (current) lines.push(current);
      }
      // Hard-break a single unbroken value (a long reference number) that is wider than the paper.
      const fitted = [];
      for (const line of lines) {
        if (ctx.measureText(line).width <= rightEdge - pad) { fitted.push(line); continue; }
        let chunk = '';
        for (const character of line) {
          const next = chunk + character;
          if (chunk && ctx.measureText(next).width > rightEdge - pad) { fitted.push(chunk); chunk = character; }
          else chunk = next;
        }
        if (chunk) fitted.push(chunk);
      }
      for (let index = 0; index < fitted.length; index += 1) {
        if (fitted[index]) rhs(fitted[index], size, weight, colour);
        if (index < fitted.length - 1) y += lineStep;
      }
    };
    const divider = () => {
      ctx.strokeStyle = printMode ? '#000' : '#d8d8d8';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pad, Math.round(y) + 0.5);
      ctx.lineTo(rightEdge, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      y += stepOf(18);
    };
    const pair = (left, rightValue, size, weight, colour) => {
      y += stepOf(size || 20);
      ctx.font = font(size, weight);
      const leftText = String(left == null ? '' : left);
      const rightText = String(rightValue == null ? '' : rightValue);
      // Long customer details drop to a second line rather than overlapping their label, and wrap
      // further if a single value is wider than the paper.
      const leftWidth = ctx.measureText(leftText).width;
      const rightWidth = ctx.measureText(rightText).width;
      if (printMode && leftText && leftWidth + rightWidth + 20 > rightEdge - pad) {
        text(leftText, size, weight, colour);
        y += stepOf(Math.round((size || 17) * 1.15));
        rightWrapped(rightText, size, weight, colour);
      } else if (printMode && rightWidth > rightEdge - pad) {
        rightWrapped(rightText, size, weight, colour);
      } else {
        text(leftText, size, weight, colour);
        rhs(rightText, size, weight, colour);
      }
    };

    // Header
    wrap(storeName, 27, '700', '#111', 0, rightEdge - pad, 34, 'center');
    if (storeAddress) wrap(storeAddress, 15, '400', '#444', 0, rightEdge - pad, 21, 'center');
    if (storePhone) wrap(storePhone, 15, '400', '#444', 0, rightEdge - pad, 21, 'center');
    y += stepOf(12);
    divider();

    // Who this khata belongs to
    centred(L.title, 22, '700', '#111');
    y += stepOf(30);
    pair(L.customer, customerName, 18, '600');
    if (customerPhone) pair(L.mobile, customerPhone, 17, '400', '#333');
    if (customerId) pair(L.custId, '#' + customerId, 17, '400', '#333');
    pair(L.date, today, 17, '400', '#333');
    if (isMonthPrint) {
      y += stepOf(6);
      divider();
      centred(monthLabel, 20, '700', '#111');
      y += stepOf(26);
    } else {
      y += stepOf(6);
      divider();
    }

    // The udhar still owed, oldest first
    y += stepOf(4);
    centred(L.section, 18, '700', '#111');
    y += stepOf(26);
    text(L.colDate, 15, '700', '#333');
    rhs(L.colAmount, 15, '700', '#333');
    y += stepOf(4);
    divider();
    if (!owed.length) {
      y += stepOf(20);
      centred(L.none, 17, '400', '#555');
      y += stepOf(8);
    } else {
      owed.slice().reverse().forEach(row => {
        y += stepOf(24);
        text(rowDate(row.entry.at), 17, '600', '#111');
        rhs(money(row.owed), 17, '700', '#111');
        y += stepOf(20);
        wrap(udharRowDescription(row.entry, ur), 15, '400', '#444', 16, rightEdge - pad - 16, 19);
      });
    }
    y += stepOf(8);
    divider();

    if (isMonthPrint && monthPaid > 0) {
      y += stepOf(4);
      centred(L.paidSection, 18, '700', '#111');
      y += stepOf(26);
      paid.slice().reverse().forEach(row => {
        y += stepOf(22);
        text(rowDate(row.entry.at), 17, '600', '#111');
        rhs('-' + money(row.paid), 17, '700', '#c0392b');
        y += stepOf(18);
        wrap(udharRowDescription(row.entry, ur), 15, '400', '#444', 16, rightEdge - pad - 16, 19);
      });
      y += stepOf(8);
      divider();
    }

    pair(L.newUdhar, money(newUdhar), 18, '600', '#267152');
    pair(L.oldUdhar, money(oldUdhar), 18, '600', '#333');
    y += stepOf(6);
    divider();
    pair(L.totalUdhar, money(round3(oldUdhar + newUdhar)), 18, '700', '#111');
    pair(L.totalPaid, money(totalPaid), 18, '600', '#c0392b');
    y += stepOf(6);
    divider();
    pair((ur ? '?? ????? ??????' : 'Overall Udhar Amount'), money(remaining), 21, '700', '#111');
    y += stepOf(6);
    divider();

    // Footer, same wording as the bill
    y += stepOf(22);
    centred(L.thanks, 16, '400');
    y += stepOf(26);
    centred('Designed and Developed By', 14, '400', '#777');
    y += stepOf(20);
    centred('Sohaib Ali', 16, '700', '#333');
    y += stepOf(20);
    centred('Mobile No: 03716055841', 14, '400', '#777');
    y += pad;
    return y;
  };
  const height = build(measure);
  canvas.height = Math.max(320, Math.ceil(height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  build(ctx);
  return canvas;
}

// Shares a drawn picture on WhatsApp. Phones that support sharing files get the image attached to the
// message straight from the share sheet; anywhere else the picture is saved so it can be attached by
// hand and WhatsApp opens already addressed. Either way the customer receives the picture itself, not
// a wall of text. Both the bill and the khata statement go through here, so they behave identically.
async function shareCanvasAsImage(canvas, fileBase, waText, phone) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not create the picture');
  const safeName = String(fileBase || 'bill').replace(/[^a-z0-9-]+/gi, '-');
  const file = new File([blob], `${safeName}.png`, { type: 'image/png' });
  // Saves the picture to the phone under the given name.
  const savePicture = () => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  // Phones that can share a file get the picture itself (WhatsApp attaches it), with the message
  // written out as the caption. This is the only way an actual image - not a text message - reaches
  // the customer, so it is tried first whenever the device supports it.
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: waText });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // Anything else (a desktop share sheet with no WhatsApp, say) falls through to the text path.
    }
  }
  // With a number on file the picture is saved to the phone first - so it is the newest item in the
  // gallery - and WhatsApp then opens already addressed, because the share sheet cannot address anyone
  // and made the cashier hunt for the number on every bill.
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits) {
    savePicture();
    const opened = window.open(`https://wa.me/${digits}?text=${encodeURIComponent(waText)}`, '_blank');
    if (opened) return 'opened';
    return 'downloaded';
  }
  savePicture();
  return 'downloaded';
}

async function shareBillImage(sale, settings, customer, labels) {
  const canvas = drawBillImage(sale, settings, customer, labels);
  return shareCanvasAsImage(canvas, String(sale.invoiceNo || 'bill'), saleBillText(sale, settings), customer && customer.phone);
}

// Reports the outcome of a WhatsApp share in the screen's own message line, so the cashier can see
// whether the picture was sent or saved.
function reportShareOutcome(outcome, report) {
  if (!report) return;
  if (outcome === 'opened') {
    report(LANG === 'ur'
      ? 'Ú¯Ø§ÛÚ© Ú©ÛŒ WhatsApp Ú†ÛŒÙ¹ Ú©Ú¾Ù„ Ú¯Ø¦ÛŒ Ø§ÙˆØ± Ù¾ÛŒØºØ§Ù… Ù„Ú©Ú¾Ø§ ÛÙˆØ§ ÛÛ’Û” Send Ø¯Ø¨Ø§Ø¦ÛŒÚºØŒ Ø§ÙˆØ± ØªØµÙˆÛŒØ± Ú†Ø§ÛÛŒÛ’ ØªÙˆ Ú¯ÛŒÙ„Ø±ÛŒ Ø³Û’ Ø³Ø¨ Ø³Û’ Ø§ÙˆÙ¾Ø± ÙˆØ§Ù„ÛŒ ØªØµÙˆÛŒØ± Ù„Ú¯Ø§ Ø¯ÛŒÚºÛ”'
      : "This customer's WhatsApp chat is open with the message written out. Press Send, and attach the newest picture from the gallery if you want the image too.");
  } else if (outcome === 'downloaded') {
    report(LANG === 'ur' ? 'ØªØµÙˆÛŒØ± Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯Ø¦ÛŒ Ø§ÙˆØ± WhatsApp Ú©Ú¾Ù„ Ú¯ÛŒØ§ ÛÛ’Û”' : 'Picture saved and WhatsApp opened.');
  } else if (outcome === 'shared') {
    report(LANG === 'ur' ? 'ØªØµÙˆÛŒØ± Ø¨Ú¾ÛŒØ¬ Ø¯ÛŒ Ú¯Ø¦ÛŒÛ”' : 'Picture sent.');
  } else {
    report(LANG === 'ur' ? 'ØªØµÙˆÛŒØ± Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯Ø¦ÛŒÛ” Ø§Ø¨ WhatsApp Ú©Ú¾ÙˆÙ„ Ú©Ø± ÛŒÛ ØªØµÙˆÛŒØ± Ø¨Ú¾ÛŒØ¬ÛŒÚºÛ”' : 'Picture saved. Open WhatsApp and send this picture.');
  }
}

async function shareBillAsImage(sale, settings, customer, report) {
  try {
    const outcome = await shareBillImage(sale, settings, customer, STRINGS[LANG] || STRINGS.en);
    reportShareOutcome(outcome, report);
  } catch (err) {
    if (report) report(friendlyError(err));
  }
}

// Sends the customer their overall khata as one picture: every udhar still owed and the total left to
// pay. Cleared money is left out, so the statement never asks for money already paid.
async function shareKhataStatement(customer, entries, balance, settings, report) {
  try {
    const canvas = drawKhataStatementImage(customer, entries, balance, settings);
    const outcome = await shareCanvasAsImage(canvas, `khata-${(customer && customer.id) || 'customer'}`, khataStatementText(customer, entries, balance, settings), customer && customer.phone);
    reportShareOutcome(outcome, report);
  } catch (err) {
    if (report) report(friendlyError(err));
  }
}

// Printing the on-screen receipt where it sits left the printer feeding out a blank sheet, because the
// modal is a fixed overlay and the print rules hide the whole app except #print-root. So the receipt is
// copied into that hidden #print-root and only the copy goes on paper. Every print button and the F4 key
// go through here, so a bill can never be printed from an empty page again.
function printPaperSize() {
  const config = loadJson(printerConfigKey, { autoPrint: false, paperSize: '80' });
  const size = String((config && config.paperSize) || '80');
  return ['58', '80', 'a4'].includes(size) ? size : '80';
}

function printReceiptNow(node) {
  const printRoot = document.getElementById('print-root');
  if (!printRoot) { window.print(); return; }
  printRoot.innerHTML = '';
  const target = node || document.querySelector('.receipt-modal:not(.saving) .receipt');
  if (target) {
    const copy = target.cloneNode(true);
    copy.removeAttribute('style');
    printRoot.appendChild(copy);
  }
  // Two frames let the browser lay the copy out before the dialog opens, which phones need.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.print();
    // Cleared once the dialog closes so the next bill starts from a clean page.
    setTimeout(() => { printRoot.innerHTML = ''; }, 1000);
  }));
}

// The same drawn bill the WhatsApp button sends, on paper instead of a message. The picture is placed
// in #print-root - the only thing the printer is allowed to see - so it prints exactly like a saved
// receipt, with no popup and nothing extra installed.
function printBillImage(sale, settings, customer, report) {
  try {
    const paper = printPaperSize();
    const canvas = drawBillImage(sale, settings, customer, STRINGS[LANG] || STRINGS.en, { print: true, paper });
    const printRoot = document.getElementById('print-root');
    if (!printRoot) throw new Error('Printing is not available on this device');
    printRoot.innerHTML = '';
    const img = document.createElement('img');
    img.className = 'bill-print-image paper-' + paper;
    img.src = canvas.toDataURL('image/png');
    printRoot.appendChild(img);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print();
      setTimeout(() => { printRoot.innerHTML = ''; }, 1000);
    }));
    if (report) report(LANG === 'ur' ? 'Ø¨Ù„ Ù¾Ø±Ù†Ù¹ Ú©Û’ Ù„ÛŒÛ’ Ø¨Ú¾ÛŒØ¬ Ø¯ÛŒØ§ Ú¯ÛŒØ§Û”' : 'Bill sent to the printer.');
  } catch (err) {
    if (report) report(friendlyError(err));
  }
}

function printKhataStatement(customer, entries, balance, settings, report) {
  try {
    const paper = printPaperSize();
    const canvas = drawKhataStatementImage(customer, entries, balance, settings, { print: true, paper });
    const printRoot = document.getElementById('print-root');
    if (!printRoot) throw new Error('Printing is not available on this device');
    printRoot.innerHTML = '';
    const img = document.createElement('img');
    img.className = 'bill-print-image paper-' + paper;
    img.src = canvas.toDataURL('image/png');
    printRoot.appendChild(img);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.print();
      setTimeout(() => { printRoot.innerHTML = ''; }, 1000);
    }));
    if (report) report(LANG === 'ur' ? 'Ú©Ú¾Ø§ØªÛ Ù¾Ø±Ù†Ù¹ Ú©Û’ Ù„ÛŒÛ’ Ø¨Ú¾ÛŒØ¬ Ø¯ÛŒØ§ Ú¯ÛŒØ§Û”' : 'Khata sent to the printer.');
  } catch (err) {
    if (report) report(friendlyError(err));
  }
}
// WhatsApp renders a fenced block as monospace, so the same aligned columns the printed receipt uses
// stay aligned on the phone. This is a real invoice layout, not a "name / qty / price" text dump.
const WA_WIDTH = 32;
const waLine = (left, right) => {
  const l = String(left == null ? '' : left);
  const r = String(right == null ? '' : right);
  if (!l) return r;
  if (!r) return l;
  const gap = Math.max(1, WA_WIDTH - l.length - r.length);
  return l + ' '.repeat(gap) + r;
};
const waRow = (left, right) => ('  ' + waLine(left, right)).slice(0, 64);
// Rules carry the same two-space indent as the rows, so the divider lines up with the text above
// and below them instead of ending two characters short.
const waRule = char => '  ' + char.repeat(WA_WIDTH);
const waCenter = text => {
  const pad = Math.max(0, Math.floor((WA_WIDTH - String(text).length) / 2));
  return ' '.repeat(pad) + text;
};
const waDateOnly = value => {
  const d = value ? new Date(value) : null;
  if (!d || isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
};
const waDate = value => {
  const d = value ? new Date(value) : null;
  if (!d || isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' })} ${d.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' })}`;
};
const plain = value => String(value == null ? '' : value).replace(/[*_`#]/g, '');
// A bill names whoever rang it up. The server keeps the account's own name and the shop's dashboard
// label apart, so prefer the label; fall back to the stored name so an older bill still reads.
const billCashierName = sale => {
  const name = (sale && (sale.createdByName || sale.createdBy)) || '';
  return String(name) || '-';
};
// Ledger rows carry the running balance of every entry. Handing the bill text the "before" figure
// lets a shared bill show previous balance -> this bill -> new balance, with no extra request.
const withPrevBalance = entry => (entry && Number.isFinite(Number(entry.balanceBefore))
  ? { ...entry, previousBalance: Number(entry.balanceBefore) }
  : entry);

// What the khata keeps is a ledger entry, not a full bill: it has the amount and a product summary but
// none of the invoice fields the bill picture is drawn from. Passing one straight to the renderer
// produced a bill with an empty item table and no total at all, so the entry is reshaped into a real
// bill first - the amount becomes the bill total, and the product summary becomes the item list.
const ledgerEntryToBill = (entry, customer) => {
  const amount = Number(entry.amount || 0);
  const settled = entry.type === 'payment' || entry.paidInFull || entry.paidAtBilling;
  // The khata carries the per-line detail for most bills, so the picture can show a real itemised
  // receipt. Older entries only kept a "name x2, name x1" summary, which is parsed as a fallback.
  const source = Array.isArray(entry.items) && entry.items.length
    ? entry.items
    : String(entry.products || '')
      .split(',')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const match = part.match(/^(.*?)\s*x\s*(\d+(?:\.\d+)?)\s*([A-Za-z]*)\s*$/);
        return { name: match ? match[1].trim() : part, qty: match ? Number(match[2]) : 1, unit: match && match[3] ? match[3] : '' };
      });
  const items = source.map(item => {
    const price = Number(item.price || 0);
    const qty = Number(item.qty || 0);
    const line = Number(item.amount != null ? item.amount : (price ? price * qty : 0));
    return { name: item.name || '', sku: item.sku || '', qty, unit: item.unit || '', price, line, cost: 0, manual: true };
  });
  return {
    invoiceNo: entry.invoiceNo || '',
    createdAt: entry.at || new Date().toISOString(),
    createdBy: entry.createdBy || '',
    customerId: (customer && customer.id) || '',
    customerName: (customer && customer.name) || '',
    customerNameAtBilling: (customer && customer.name) || '',
    paymentType: settled ? 'Cash' : 'Credit',
    paymentOnly: entry.type === 'payment',
    reference: entry.reference || '',
    paidAmount: settled ? amount : 0,
    receivedAmount: settled ? amount : 0,
    dueAmount: settled ? 0 : amount,
    previousBalance: entry.balanceBefore,
    finalBalance: Number.isFinite(Number(entry.balanceAfter)) ? Number(entry.balanceAfter) : undefined,
    discount: 0,
    additionalDiscount: 0,
    tax: 0,
    subtotal: amount,
    total: amount,
    // Only the summary fallback has no per-line rate to show, and there the columns are left out
    // rather than filled with a figure that was never recorded.
    summaryOnly: !Array.isArray(entry.items) || !entry.items.length,
    items
  };
};

// A found bill (from the reverse lookup) reshaped into the same object the bill picture is drawn from,
// so the counter can see the exact bill - items, rates and totals - before reversing it.
const lookupResultToBill = lookup => {
  const sale = (lookup && lookup.sale) || {};
  const customer = (lookup && lookup.customer) || null;
  const items = ((lookup && lookup.items) || []).map(item => {
    const qty = Number(item.qty) || 0;
    const price = Number(item.price) || 0;
    return {
      name: item.name || '',
      sku: item.sku || '',
      qty,
      unit: item.unit || '',
      price,
      amount: item.amount != null ? Number(item.amount) : Math.round(price * qty)
    };
  });
  return {
    invoiceNo: sale.invoiceNo,
    createdAt: sale.createdAt,
    createdBy: sale.createdByName || '',
    createdByName: sale.createdByName || '',
    customerId: customer ? customer.id : '',
    customerName: customer ? customer.name : '',
    customerNameAtBilling: customer ? customer.name : '',
    paymentType: sale.paymentType,
    reference: sale.reference || '',
    subtotal: sale.subtotal,
    discount: sale.discount,
    additionalDiscount: 0,
    tax: sale.tax,
    total: sale.total,
    paidAmount: sale.paidAmount,
    dueAmount: sale.dueAmount,
    items
  };
};

function waHeader(settings) {
  const storeName = plain((settings && settings.storeName) || 'Faislabadi General Store');
  const rows = [waCenter('*' + storeName + '*')];
  if (settings && settings.address) rows.push(waCenter(plain(settings.address)));
  if (settings && settings.phone) rows.push(waCenter(plain(settings.phone)));
  return rows;
}
function waFooter(settings) {
  const rows = [waRule('-')];
  if (settings && settings.address) rows.push(waCenter(plain(settings.address)));
  if (settings && settings.phone) rows.push(waCenter('Tel: ' + plain(settings.phone)));
  rows.push(waCenter(LANG === 'ur' ? 'Ø´Ú©Ø±ÛŒÛ! Ø¯ÙˆØ¨Ø§Ø±Û ØªØ´Ø±ÛŒÙ Ù„Ø§Ø¦ÛŒÚºÛ”' : 'Thank you! Please visit again.'));
  return rows;
}
// Walks the same blocks the printed receipt shows, in the same order and with the same wording, so
// the WhatsApp message is a readable copy of the printed bill rather than a separate format.
function saleBillText(sale, settings) {
  const rows = [];
  const total = Number(sale.total != null ? sale.total : sale.amount) || 0;
  const paid = Number(sale.paidAmount != null ? sale.paidAmount : (sale.paidAtBilling || 0)) || 0;
  const due = Math.max(0, total - paid);
  const handed = Math.max(paid, Number(sale.receivedAmount) || 0);
  const change = Math.max(0, handed - total);
  const prevBalance = Number(sale.previousBalance);
  const created = new Date(sale.createdAt || sale.at || 0);
  const timeText = isNaN(created.getTime()) ? '' : created.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
  const methodLabel = sale.paymentType === 'Credit'
    ? (paid > 0 && paid < total ? t('partialPayment') : t('udhaarPayment'))
    : (sale.paymentType === 'Card' ? t('card') : t('cash'));

  // --- Receipt header ---
  rows.push(...waHeader(settings));
  rows.push(waRule('-'));
  // --- Receipt meta, in printed order ---
  rows.push(waRow(t('invoiceWord'), sale.invoiceNo || t('pendingInvoice')));
  rows.push(waRow(t('dateLabel'), waDateOnly(sale.createdAt || sale.at)));
  rows.push(waRow(t('hPaymentTime'), timeText));
  rows.push(waRow(t('cashierLabel'), plain(billCashierName(sale))));
  rows.push(waRow(t('customerLabel'), plain(sale.customerNameAtBilling || sale.customerName) || t('walkIn')));
  rows.push(waRow(t('paymentLabel'), methodLabel));
  if (sale.reference) rows.push(waRow(t('referenceLabel'), plain(sale.reference)));
  if (sale.offlineDraft) rows.push(waRow('Status', 'OFFLINE - WILL SYNC'));
  rows.push(waRule('-'));
  // --- Item table: name / qty+unit / rate / amount, the four printed columns ---
  rows.push(waRow('  ' + t('hProduct'), t('qtyShort')));
  rows.push(waRow('  ' + t('rateLabel'), t('totalWord')));
  rows.push(waRule('-'));
  (sale.items || []).forEach((item, itemIndex) => {
    const qty = Number(item.qty) || 0;
    const price = Number(item.price) || 0;
    const amount = item.amount != null ? Number(item.amount) : qty * price;
    rows.push(waRow('  ' + (itemIndex + 1) + '. ' + plain(item.name), `${qty}${item.unit ? ' ' + unitName(item.unit) : ''}`));
    rows.push(waRow(`    @ ${moneyRate(price)}`, moneyRate(amount)));
  });
  rows.push(waRule('-'));
  // --- Totals block, same rows as the printed receipt ---
  const subtotal = Number(sale.subtotal) || (total + (Number(sale.discount) || 0) - (Number(sale.tax) || 0));
  rows.push(waRow(t('subtotal'), money(subtotal)));
  if (Number(sale.discount) > 0) rows.push(waRow(t('discount'), '- ' + money(sale.discount)));
  if (Number(sale.additionalDiscount) > 0) rows.push(waRow(t('additionalDiscount'), '- ' + money(sale.additionalDiscount)));
  if (Number(sale.tax) > 0) rows.push(waRow(t('taxWord'), money(sale.tax)));
  rows.push(waRow('*' + t('grandTotalLabel') + '*', '*' + money(total) + '*'));
  if (handed > 0) rows.push(waRow(t('amountReceived'), money(handed)));
  if (change > 0) rows.push(waRow(t('changeLabel'), money(change)));
  if (Number.isFinite(prevBalance) && prevBalance > 0) {
    rows.push(waRow(t('remainingUdhar'), money(prevBalance)));
    rows.push(waRow(t('paidLabel'), money(paid)));
    rows.push(waRule('-'));
    rows.push(waRow('*' + t('newBalance') + '*', '*' + money(prevBalance + due) + '*'));
  }
  if (sale.delivery && typeof sale.delivery === 'object') {
    const shown = DELIVERY_FIELDS.filter(([key]) => sale.delivery[key]);
    if (shown.length) {
      rows.push(waRule('-'));
      rows.push(waCenter(t('deliveryInfo')));
      shown.forEach(([key, labelKey]) => rows.push(waRow('  ' + t(labelKey), plain(sale.delivery[key]))));
    }
  }
  rows.push(waRule('-'));
  rows.push(waCenter('[' + methodLabel + ']'));
  rows.push(...waFooter(settings));
  rows.push(waCenter('Designed and Developed By'));
  rows.push(waCenter('Sohaib Ali - 03716055841'));
  return '```\n' + rows.join('\n') + '\n```';
}
// The written twin of the statement picture: the same udhar rows and the same total, so a phone that
// only gets the caption still reads a statement that matches the image. Cleared money is never listed.
function khataStatementText(customer, entries, balance, settings) {
  const ur = LANG === 'ur';
  const rows = [];
  const owed = outstandingUdhar(entries).slice().reverse();
  const paid = paidUdhar(entries).slice().reverse();
  const totalPaid = round3(paid.reduce((sum, row) => sum + row.paid, 0));
  rows.push(...waHeader(settings));
  rows.push(waRule('='));
  rows.push(waCenter('*' + (ur ? 'Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛ' : 'UDHAR KHATA') + '*'));
  rows.push(waRow(ur ? 'Ú¯Ø§ÛÚ©' : 'Customer', plain(customer && customer.name)));
  if (customer && customer.phone) rows.push(waRow(ur ? 'Ù…ÙˆØ¨Ø§Ø¦Ù„' : 'Mobile', plain(customer.phone)));
  if (customer && customer.id) rows.push(waRow(ur ? 'Ú¯Ø§ÛÚ© Ù†Ù…Ø¨Ø±' : 'Customer ID', '#' + plain(customer.id)));
  rows.push(waRow(ur ? 'ØªØ§Ø±ÛŒØ®' : 'Date', waDate(new Date().toISOString())));
  rows.push(waRule('-'));
  rows.push(waCenter('*' + (ur ? 'Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± (ØªÙØµÛŒÙ„)' : 'OUTSTANDING UDHAR') + '*'));
  rows.push(waRow(ur ? 'ØªØ§Ø±ÛŒØ®' : 'Date', ur ? 'Ø±Ù‚Ù…' : 'Amount'));
  rows.push(waRule('-'));
  if (!owed.length) {
    rows.push(waCenter(ur ? 'Ú©ÙˆØ¦ÛŒ Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø± Ù†ÛÛŒÚº' : 'No udhar pending'));
  } else {
    // Oldest first, so the customer reads their udhar in the order it happened.
    owed.forEach(row => {
      rows.push(waRow('  ' + waDate(row.entry.at), money(row.owed)));
      rows.push(waRow('    ' + udharRowDescription(row.entry, ur), ''));
    });
  }
  rows.push(waRule('-'));
  // Only the total paid is shown to the customer; the date of each payment stays out of the shared bill.
  if (totalPaid > 0) rows.push(waRow(ur ? 'Ú©Ù„ ÙˆØµÙˆÙ„ Ø´Ø¯Û' : 'TOTAL PAID', money(totalPaid)));
  rows.push(waRow('*' + (ur ? 'Ú©Ù„ Ø¨Ø§Ù‚ÛŒ Ø§ÙØ¯Ú¾Ø§Ø±' : 'TOTAL REMAINING') + '*', '*' + money(balance) + '*'));
  rows.push(...waFooter(settings));
  return '```\n' + rows.join('\n') + '\n```';
}

function ScanCamera({ onCode, onClose }) {
  const videoRef = React.useRef(null);
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  useEffect(() => {
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(t('cameraUnsupported'));
      return undefined;
    }
    let cancelled = false;
    let raf = 0;
    function stopTracks() {
      if (videoRef.current && videoRef.current.srcObject) {
        videoRef.current.srcObject.getTracks().forEach(track => track.stop());
        videoRef.current.srcObject = null;
      }
    }
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        videoRef.current.srcObject = stream;
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] });
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          if (videoRef.current.readyState >= 2) {
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes && codes.length && codes[0].rawValue) {
                stopTracks();
                onCode(String(codes[0].rawValue));
                return;
              }
            } catch (_) {}
          }
          raf = requestAnimationFrame(tick);
        };
        try { await videoRef.current.play(); } catch (_) {}
        raf = requestAnimationFrame(tick);
      } catch (err) {
        if (err && err.name === 'NotAllowedError') setError(t('cameraDenied'));
        else if (err && err.name === 'NotFoundError') setError(t('noCamera'));
        else setError(t('cameraUnsupported'));
      }
    }
    start();
    return () => { cancelled = true; stopTracks(); cancelAnimationFrame(raf); };
  }, []);
  function submitManual(event) {
    event.preventDefault();
    const code = manual.trim();
    if (!code) return;
    onCode(code);
  }
  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'scan-card', onClick: function(e) { e.stopPropagation(); } },
      h('header', { className: 'khata-head' }, h('div', null, h('p', { className: 'eyebrow' }, t('cameraScanTitle')), h('h2', null, t('scanCamera')))),
      h('div', { className: 'scan-feed' }, h('video', { ref: videoRef, className: 'scan-video', autoPlay: true, playsInline: true, muted: true })),
      error && h('div', { className: 'notice' }, error),
      !error && h('p', { className: 'scan-hint' }, t('cameraNote')),
      h('form', { className: 'scan-manual', onSubmit: submitManual },
        h('input', { value: manual, onChange: e => setManual(e.target.value), placeholder: t('typeBarcodeLabel'), autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false }),
        h('button', { className: 'primary', type: 'submit' }, t('add'))),
      h('div', { className: 'success-actions' }, h('button', { className: 'secondary', onClick: onClose }, t('closeScan'))))),
    document.body);
}

function POS({ client, data, refresh, applySale, applyCustomer, online, setOnline, go }) {
  const restoredRef = React.useRef(null);
  if (restoredRef.current === null) restoredRef.current = readPosDraft() || {};
  const restored = restoredRef.current;
  const restoredCustomerId = restored.customerId && (restored.customerId === 'cus_walkin' || (data.customers || []).some(row => row.id === restored.customerId))
    ? restored.customerId
    : 'cus_walkin';
  const restoredCustomerName = restoredCustomerId === 'cus_walkin'
    ? ''
    : ((data.customers || []).find(row => row.id === restoredCustomerId) || {}).name || '';
  const [query, setQuery] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [quickQty, setQuickQty] = useState('');
  const [quickUom, setQuickUom] = useState('pcs');
  const [quickPrice, setQuickPrice] = useState('');
  const skipCompletionRef = React.useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchIndex, setSearchIndex] = useState(-1);
  // Hover is a purely visual pointer state and is cleared as soon as the pointer leaves the list.
  // searchIndex is the real keyboard selection, so moving the mouse can never make a row look
  // selected - and Enter always acts on the keyboard selection only.
  const [searchHover, setSearchHover] = useState(-1);
  const [cart, setCart] = useState(Array.isArray(restored.cart) ? restored.cart : []);
  // Which bill row the pointer/focus is on. Visual only - it never changes what is billed.
  const [focusIndex, setFocusIndex] = useState(-1);
  const [customerSearch, setCustomerSearch] = useState(restoredCustomerName);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerIdx, setCustomerIdx] = useState(-1);
  const [customerHover, setCustomerHover] = useState(-1);
  const [customerId, setCustomerId] = useState(restoredCustomerId);
  // A walk-in bill can still carry a name - "Ahmed from the corner shop" - so the printed and WhatsApp
  // bill reads like a real receipt without the shop having to create a customer account for a one-off
  // buyer. It is free text stored on the bill only, never on the customer list.
  const [walkInName, setWalkInName] = useState(restored.walkInName || '');
  // The name the cashier typed into the customer box that did not match anyone. Offered as a
  // one-tap "add this customer" so billing never has to stop and go to the customers page.
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [paymentType, setPaymentType] = useState(restored.paymentType || 'Cash');
  const [receivedInput, setReceivedInput] = useState(restored.receivedInput != null ? String(restored.receivedInput) : '');
  const [discount, setDiscount] = useState(restored.discount != null ? String(restored.discount) : '');
  const [additionalDiscount, setAdditionalDiscount] = useState(restored.additionalDiscount != null ? String(restored.additionalDiscount) : '');
  const [reference, setReference] = useState(restored.reference || '');
  // A free-text extra charge for the bill: a name, a quantity and a per-unit amount. It is added on
  // top of the products as a normal manual line, so it shows in the total, on the printed bill and in
  // the customer's khata without any special handling anywhere else.
  const [extraCharge, setExtraCharge] = useState({ title: '', qty: '1', amount: '' });
  // The charge box is filled from the saved bill after the first paint, so the default state above
  // stays the single obvious starting point for a brand-new bill.
  useEffect(() => {
    if (restored.extraCharge && typeof restored.extraCharge === 'object') {
      setExtraCharge({
        title: String(restored.extraCharge.title || ''),
        qty: String(restored.extraCharge.qty ?? '1'),
        amount: String(restored.extraCharge.amount ?? '')
      });
    }
  }, []);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({ name: '', price: '', qty: '1', unit: 'pcs' });
  const [receipt, setReceipt] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [khataOpen, setKhataOpen] = useState(false);
  // When a bill is completed for a named customer, their khata is the natural next screen. It is opened
  // once the receipt is dismissed so the printed bill is the last thing on screen while it prints.
  const [khataAfterReceipt, setKhataAfterReceipt] = useState(false);
  const [message, setMessage] = useState('');
  const [profile, setProfile] = useState(null);
  const [profileTick, setProfileTick] = useState(0);
  const [charging, setCharging] = useState(false);
  const chargingRef = React.useRef(false);
  const profileFor = React.useRef('');
  // Last allowed stock per product id, in the product's own base unit. The server is still the
  // authority, but this lets the qty box warn before a round trip when a line is billed in grams.
  const stockLimits = React.useRef({});
  const searchRef = React.useRef(null);
  const quickQtyRef = React.useRef(null);
  const quickScanRef = React.useRef(null);
  const quickUomRef = React.useRef(null);
  const quickPriceRef = React.useRef(null);
  const quickAddRef = React.useRef(null);
  const customerInputRef = React.useRef(null);
  const billRef = React.useRef(null);
  const printerCfg = loadJson(printerConfigKey, { autoPrint: false, paperSize: '80' });
  const activeProducts = (data.products || []).filter(product => product.active && product.status !== 'inactive');
  const barcodeMap = React.useMemo(() => {
    const map = {};
    activeProducts.forEach(product => {
      if (product.barcode) map[String(product.barcode).toLowerCase()] = product;
      if (product.sku) map[String(product.sku).toLowerCase()] = map[String(product.sku).toLowerCase()] || product;
    });
    return map;
  }, [data.products]);
  const q = searchTerm.trim().toLowerCase();
  const shown = q
    ? activeProducts.filter(product => productSearchText(product).includes(q))
    : [];
  const selectedSearchProduct = (searchIndex >= 0 && shown[searchIndex]) || (shown.length === 1 ? shown[0] : null);
  useEffect(() => {
    if (!selectedSearchProduct) { setQuickQty(''); setQuickUom('pcs'); setQuickPrice(''); return; }
    setQuickQty('1');
    setQuickUom(selectedSearchProduct.unit || 'pcs');
    setQuickPrice(Number(selectedSearchProduct.price) > 0 ? String(Number(selectedSearchProduct.price)) : '');
  }, [selectedSearchProduct && selectedSearchProduct.id]);
  // The extra charge is folded in as one more line so the grand total, the bill and the khata all see
  // the same money. The typed Amount is the whole charge - Qty is only how many of it, so the per-unit
  // rate is worked out from the two and the line always adds up to exactly the Amount.
  const chargeQty = Math.max(0, round3(Number(extraCharge.qty) || 0));
  const chargeAmount = Math.max(0, round3(Number(extraCharge.amount) || 0));
  const chargeTitle = String(extraCharge.title || '').trim();
  const chargeActive = Boolean(chargeTitle) && chargeAmount > 0;
  const chargeQtyDisplay = chargeQty > 0 ? chargeQty : 1;
  const chargeLine = chargeActive ? { productId: null, name: chargeTitle, sku: '', unit: '', qty: chargeQtyDisplay, price: round3(chargeAmount / chargeQtyDisplay), manual: true, extra: true } : null;
  const billItems = chargeLine ? [...cart, chargeLine] : cart;
  const subtotal = billItems.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0);
  const discountNum = Math.max(0, Number(discount) || 0);
  const addDiscNum = Math.max(0, Number(additionalDiscount) || 0);
  const mainD = Math.min(discountNum, subtotal);
  const extraD = Math.min(addDiscNum, Math.max(0, subtotal - mainD));
  const combinedD = Math.round(mainD + extraD);
  const total = Math.max(0, Math.round(subtotal) - combinedD);
  const isCredit = paymentType === 'Credit' || paymentType === 'Partial';
  let receivedNum = Math.max(0, Math.round(Number(receivedInput) || 0));
  if (!isCredit && receivedInput === '') receivedNum = total;
  if (isCredit) receivedNum = Math.min(total, receivedNum);
  const paidNow = isCredit ? receivedNum : total;
  const dueAmount = Math.max(0, total - paidNow);
  const changeAmount = !isCredit ? Math.max(0, receivedNum - total) : 0;
  const selectedCustomer = (data.customers || []).find(item => item.id === customerId);
  const totalQty = cart.reduce((sum, item) => sum + Number(item.qty), 0);
  const totalPacks = cart.filter(item => ['pack', 'dozen', 'boree'].includes(item.unit)).reduce((sum, item) => sum + Number(item.qty), 0);
  const hasCharge = chargeActive;

  function flash(text) { setMessage(text); setTimeout(() => { setMessage(m => (m === text ? '' : m)); }, 2600); }

  function addProduct(product) {
    setCart(items => {
         const old = items.find(item => item.productId === product.id);
         if (old) return items.map(item => item.productId === product.id ? { ...item, qty: round3(Number(item.qty) + (isWeightUnit(item.unit) ? 0.25 : 1)) } : item);
         // productUnit/basePrice let a later UOM change on this row convert the qty and the rate.
         return [...items, { productId: product.id, name: product.name, sku: product.sku || '', price: Number(product.price), basePrice: Number(product.price), productUnit: product.unit, qty: 1, unit: product.unit, manual: false, customRate: false, mode: 'qty' }];
    });
    flash(LANG === 'ur' ? `${product.name} Ø´Ø§Ù…Ù„ ÛÙˆ Ú¯Ø¦ÛŒÛ”` : `${product.name} added.`);
  }

  function addFromSearch(product, options) {
    const qtyOverride = options && options.qty;
    const priceOverride = options && options.price;
    const uomOverride = options && options.uom;
    if (qtyOverride != null || priceOverride != null || uomOverride) {
      addProductQty(product, qtyOverride != null ? qtyOverride : 1, priceOverride, uomOverride);
    } else {
      addProduct(product);
    }
    setQuery('');
    setSearchTerm('');
    setSearchOpen(false);
    setSearchIndex(-1);
    setQuickQty('');
    setQuickPrice('');
    if (searchRef.current) searchRef.current.focus();
  }

  function addProductQty(product, qty, priceOverride, uomOverride) {
    const selectedUnit = uomOverride || product.unit || 'pcs';
    const addQty = isWeightUnit(selectedUnit) ? round3(Number(qty)) : Math.max(1, Math.round(Number(qty) || 1));
    const hasPrice = priceOverride !== '' && priceOverride != null && Number(priceOverride) >= 0;
    const defaultPrice = rateForUnit(Number(product.price) || 0, selectedUnit, product.unit || selectedUnit, product);
    const nextPrice = hasPrice ? round3(Number(priceOverride)) : round3(defaultPrice);
    setCart(items => {
         const old = items.find(item => item.productId === product.id && item.unit === selectedUnit);
         if (old) return items.map(item => (item.productId === product.id && item.unit === selectedUnit) ? { ...item, qty: round3(Number(item.qty) + addQty), price: hasPrice ? nextPrice : item.price, basePrice: hasPrice ? nextPrice : item.basePrice, customRate: hasPrice ? true : item.customRate } : item);
         return [...items, { productId: product.id, name: product.name, sku: product.sku || '', price: nextPrice, basePrice: nextPrice, productUnit: product.unit || selectedUnit, qty: addQty, unit: selectedUnit, manual: false, customRate: hasPrice, mode: 'qty' }];
    });
    flash(LANG === 'ur' ? `${product.name} ${addQty} ${unitLabel(selectedUnit)} Ø´Ø§Ù…Ù„ ÛÙˆÚ¯Ø¦ÛŒÚº` : `${addQty} ${unitLabel(selectedUnit)} of ${product.name} added.`);
    if (searchRef.current) searchRef.current.focus();
  }

  function addManualItem(event) {
    event.preventDefault();
    const price = Number(manual.price);
    const qty = Number(manual.qty);
    if (!manual.name.trim() || price <= 0 || qty <= 0) { flash(LANG === 'ur' ? 'Ù†Ø§Ù…ØŒ Ù‚ÛŒÙ…Øª Ø§ÙˆØ± ØªØ¹Ø¯Ø§Ø¯ Ø¯Ø±Ø³Øª Ù„Ú©Ú¾ÛŒÚºÛ”' : 'Enter a valid name, price and quantity.'); return; }
    setCart(items => [...items, { productId: null, name: manual.name.trim(), sku: '', price, qty, unit: manual.unit, manual: true, mode: 'qty' }]);
    setManual({ name: '', price: '', qty: '1', unit: 'pcs' });
    flash(`${manual.name.trim()} ${LANG === 'ur' ? 'Ø´Ø§Ù…Ù„ ÛÙˆØ¦ÛŒÛ”' : 'added.'}`);
  }

  function changeQty(index, delta) {
    setCart(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, qty: round3((Number(item.qty) || 0) + delta) } : item).filter(item => Number(item.qty) > 0));
  }

  function setLineQty(index, value) {
    setCart(items => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const price = Number(item.price) || 0;
      // Qty is kept in the unit shown on the row; the server converts it to the product's base unit
      // for stock, so the cashier can enter 500 gram on a kg product.
      const qty = Math.max(0, round3(Number(value) || 0));
      return { ...item, qty, amount: round3(price * qty) };
    }));
  }

  function setLineAmount(index, value) {
    setCart(items => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const price = Number(item.price) || 0;
      const amount = Math.max(0, round3(Number(value) || 0));
      return { ...item, amount, qty: price ? round3(amount / price) : 0 };
    }));
  }

  function setLinePrice(index, value) {
    // The rate is the source of truth, so editing it returns the row to rate x qty. customRate marks
    // the line so a later UOM change re-prices from here instead of snapping back to list price.
    setCart(items => items.map((item, itemIndex) => (itemIndex === index
      ? { ...item, price: Math.max(0, round3(Number(value) || 0)), customRate: true, mode: 'qty' }
      : item)));
  }

  function setLineUnit(index, value) {
    // Re-price the line from the product's own rate unless the cashier typed a custom one. Measured
    // goods keep the same physical amount (2 kg becomes 2000 gram), but counted goods keep the number
    // the cashier typed (1 box becomes 1 pack, never 0.16 of one), because whole units are what the
    // counter actually sells.
    setCart(items => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const from = item.unit;
      if (from === value) return item;
      const baseUnit = item.productUnit || from;
      // The product decides what a pack holds, so its own conversion is the one used here.
      const product = item.productId ? activeProducts.find(row => row.id === item.productId) : null;
      // Nothing sensible to convert between different kinds of unit (gram of a litre product), so
      // leave the numbers alone instead of guessing. The dropdown only offers these anyway.
      if (!productUom(product, value)
        && unitDimension(from) && unitDimension(baseUnit) && unitDimension(value)
        && !(unitDimension(value) === unitDimension(baseUnit))) return item;
      const qty = Number(item.qty) || 0;
      // The number the cashier typed stays exactly as typed when only the unit label changes. Switching
      // kilo to gram must not silently turn "2" into "2000"; the cashier can add the zeros themselves.
      // The rate is what moves with the unit, so the line's value stays right either way.
      const newQty = qty;
      // A typed rate belongs to the unit it was typed in, so lift it to the product's base unit
      // first. Without this, a custom Rs 120/kg typed in kilo would be read as Rs 120 per gram
      // base and jump by a factor of 1000.
      const baseRate = item.customRate
        ? rateToBase((Number(item.price) || 0), from, baseUnit, product)
        : (Number(item.basePrice) || Number(item.price) || 0);
      const price = rateForUnit(baseRate, value, baseUnit, product);
      const amount = item.mode === 'amt' ? round3(price * newQty) : undefined;
      return { ...item, unit: value, qty: newQty, price, amount: amount === undefined ? item.amount : amount };
    }));
  }

  function toggleLineMode(index) {
    setCart(items => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const price = Number(item.price) || 0;
      const qty = Number(item.qty) || 1;
      const amount = Number(item.amount) || round3(price * qty) || 0;
      if (item.mode === 'qty') return { ...item, mode: 'amt', amount: round3(price * qty) };
      return { ...item, mode: 'qty', qty: price ? round3(amount / price) : qty };
    }));
  }

  function removeLine(index) {
    setCart(items => items.filter((_, itemIndex) => itemIndex !== index));
  }

  const customers = (data.customers || []).filter(customer => {
    const customerQ = customerSearch.trim().toLowerCase();
    if (!customerQ) return false;
    return `${customer.name || ''} ${customer.phone || ''}`.toLowerCase().includes(customerQ);
  });

  // Only offer to create a customer when the typed text is not already someone in the list. Offering
  // it next to an exact match is how two accounts for one person end up on the same khata.
  const typedName = customerSearch.trim();
  const canAddTypedCustomer = Boolean(typedName) && !customerQExact(typedName);
  function customerQExact(name) {
    const q = name.trim().toLowerCase();
    return (data.customers || []).some(customer => String(customer.name || '').trim().toLowerCase() === q);
  }

  function selectCustomer(customer) {
    setCustomerId(customer.id);
    setCustomerSearch(customer.id === 'cus_walkin' ? '' : customer.name);
    // The typed name belongs to the walk-in bill only. Picking a real customer clears it so the two
    // cannot disagree about whose name goes on the receipt.
    if (customer.id !== 'cus_walkin') setWalkInName('');
    setCustomerOpen(false);
    setCustomerIdx(-1);
    // Naming a customer means the goods go on their khata, so default the bill to udhar.
    // Tapping Cash/Card (or Full) switches it back to a paid sale.
    setPaymentType(customer.id === 'cus_walkin' ? 'Cash' : 'Credit');
    setReceivedInput(customer.id === 'cus_walkin' ? '' : '0');
    // The khata panel beside the search box must never keep the previous person's rows on screen under
    // the new name, so the ledger is dropped the instant the pick changes and refilled by the fetch
    // below. Only when the person actually changes: tapping the name that is already selected must not
    // blank the panel, because the fetch is keyed on the customer id and would never run again.
    if (profileFor.current !== customer.id) {
      profileFor.current = customer.id;
      setProfile(null);
    }
  }

  useEffect(() => {
    let stopped = false;
    if (!customerId || customerId === 'cus_walkin') {
      profileFor.current = '';
      setProfile(null);
      return undefined;
    }
    // Only blank the panel when the cashier actually switches customer. Refreshing the same
    // customer's ledger keeps the old rows on screen, so the bill just completed never disappears
    // and never leaves an empty "loading" panel behind.
    if (profileFor.current !== customerId) {
      profileFor.current = customerId;
      setProfile(null);
    }
    client.get(`/api/customers/${customerId}/ledger`)
      .then(payload => { if (!stopped) setProfile(payload); })
      .catch(() => {});
    return () => { stopped = true; };
  }, [customerId, client, data.user && data.user.role, profileTick]);

  function resetSale(options) {
    const keepCustomerId = (options && options.keepCustomerId) || 'cus_walkin';
    setCart([]);
    setFocusIndex(-1);
    setCustomerId(keepCustomerId);
    if (keepCustomerId === 'cus_walkin') setCustomerSearch('');
    setWalkInName('');
    setCustomerOpen(false);
    setCustomerIdx(-1);
    // Keep the same udhar-by-default rule for a customer who is still selected.
    setPaymentType(keepCustomerId === 'cus_walkin' ? 'Cash' : 'Credit');
    setReceivedInput(keepCustomerId === 'cus_walkin' ? '' : '0');
    setDiscount('');
    setAdditionalDiscount('');
    setReference('');
    setExtraCharge({ title: '', qty: '1', amount: '' });
    setManualOpen(false);
    setManual({ name: '', price: '', qty: '1', unit: 'pcs' });
    setSearchOpen(false);
    setSearchIndex(-1);
    setQuery('');
    setSearchTerm('');
    // Clear the saved bill straight away as well as through the effect below. If the cashier changes
    // tab while the sale is still saving, this component is already unmounted when the answer comes
    // back, so the effect cannot run - and the completed bill would otherwise reappear next time.
    try {
      saveJson(posDraftKey, {
        cart: [],
        customerId: keepCustomerId,
        walkInName: '',
        paymentType: keepCustomerId === 'cus_walkin' ? 'Cash' : 'Credit',
        receivedInput: keepCustomerId === 'cus_walkin' ? '' : '0',
        discount: '',
        additionalDiscount: '',
        reference: '',
        extraCharge: { title: '', qty: '1', amount: '' },
        });
    } catch (_) {}
  }

  async function syncQueuedSales() {
    const queued = loadJson(queueKey, []);
    if (!queued.length) return;
    try {
      await client.post('/api/sync', { sales: queued });
      saveJson(queueKey, []);
      flash(LANG === 'ur' ? 'Ø¢Ù Ù„Ø§Ø¦Ù† Ø³ÛŒÙ„Ø² Ø³Ù†Ú© ÛÙˆ Ú¯Ø¦ÛŒÚºÛ”' : 'Offline sales synced.');
      refresh();
    } catch (_) {
      setOnline(false);
    }
  }

  function buildPayload() {
    const payload = {
      // Built once per cart and reused by any retry of that same cart, so the server can recognise a
      // repeat and answer with the bill it already saved. The random tail keeps two bills completed
      // in the same millisecond from being mistaken for one.
      clientId: `client_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      customerId,
      // Only a walk-in bill takes a free-text name; a registered customer always bills under their own.
      customerName: customerId === 'cus_walkin' ? walkInName.trim() : '',
      paymentType: paymentType === 'Partial' ? 'Credit' : paymentType,
      discount: mainD,
      additionalDiscount: extraD,
      items: billItems.map(item => ({ ...item })),
      taxRate: 0,
      reference: reference.trim(),
      delivery: null
    };
    if (isCredit) payload.paidAmount = paidNow;
    return payload;
  }

  // The bill exactly as it stands in the browser right now. Both the on-screen preview and the instant
  // receipt that Complete puts up are built here, so the two can never drift apart.
  function localBill(overrides) {
    return {
      preview: !overrides || !overrides.offlineDraft,
      invoiceNo: 'FS-' + Date.now().toString().slice(-6),
      createdAt: new Date().toISOString(),
      createdBy: (data.user && (data.user.displayName || data.user.name)) || '',
      createdByName: (data.user && (data.user.displayName || data.user.name)) || '',
      customerId,
      customerName: customerId === 'cus_walkin' ? walkInName.trim() : '',
      customerNameAtBilling: (selectedCustomer && selectedCustomer.name) || (customerId === 'cus_walkin' ? walkInName.trim() : ''),
      paymentType,
      source: 'preview',
      items: billItems.map(item => ({ ...item, manual: !item.productId })),
      subtotal: Math.round(subtotal),
      discount: combinedD,
      additionalDiscount: extraD,
      tax: 0,
      taxRate: 0,
      total,
      paidAmount: isCredit ? paidNow : total,
      dueAmount: isCredit ? dueAmount : 0,
      reference: reference.trim(),
      delivery: null,
      returnStatus: 'none',
      ...overrides
    };
  }

  function previewSale() {
    if (!cart.length || cart.some(item => !(Number(item.qty) > 0))) {
      flash(t('completeSaleBlockedCart'));
      return;
    }
    if (dueAmount > 0 && (!selectedCustomer || customerId === 'cus_walkin')) {
      flash(t('partialNeedsCustomer'));
      return;
    }
    setReceipt(localBill());
  }

  async function charge(printAfter) {
    // Guard against a double tap / double F2 sending the same cart twice and billing the customer
    // for two identical invoices.
    if (chargingRef.current) return;
    if (!cart.length || cart.some(item => !(Number(item.qty) > 0))) {
      setMessage(t('completeSaleBlockedCart'));
      return;
    }
    if (dueAmount > 0 && (!selectedCustomer || customerId === 'cus_walkin')) {
      setMessage(t('partialNeedsCustomer'));
      return;
    }
    if (!isCredit && receivedNum < total) {
      setMessage(t('cashNeedsFull'));
      return;
    }
    let warnNoStock = false;
    for (const item of cart) {
      if (item.manual || !item.productId) continue;
      const product = activeProducts.find(p => p.id === item.productId);
      if (!product) continue;
      // Compare in the product's base unit, because that is how stock is stored. Billing 2000 gram
      // against a 0.5 kg product must not be read as 2000 kg.
      const baseQty = round3(Number(item.qty) * unitToBase(item.unit, product.unit, product));
      // Only enforce the limit when a real stock figure was entered. Most products here have never
      // been given one and read as 0, and treating that as "none left" made Complete & Print refuse
      // the whole bill, so the counter simply could not sell.
      const onHand = Number(product.stock || 0);
      if (onHand > 0 && baseQty > onHand + 1e-9) {
        setMessage(t('quantityTooHigh').replace('{stock}', String(round3(product.stock))).replace('{unit}', unitLabel(product.unit)).replace('{name}', product.name));
        return;
      }
      if (onHand <= 0) warnNoStock = true;
    }
    const payload = buildPayload();
    chargingRef.current = true;
    setCharging(true);
    // The bill goes on screen the instant the button is tapped, not after the save comes back. The hosted
    // server takes well over a second to answer a sale and until it did there was nothing on screen at
    // all, so the counter just watched a dead button and could not tell a slow save from a stuck one.
    // Every figure on the receipt is already known locally; only the invoice number is not, so it is
    // marked as still being issued and swapped for the real one the moment the server answers.
    setReceipt(localBill({ saving: true }));
    const shouldPrint = !!(printAfter || printerCfg.autoPrint);
    if (shouldPrint) schedulePrint();
    try {
      const response = await client.post('/api/sales', payload);
      // The response carries the saved invoice plus the customer's recalculated row. The receipt and
      // the khata only need the invoice, so the extra row is kept out of the stored sale.
      const sale = response.customer ? { ...response, customer: undefined } : response;
      // Snapshot the balance from before the bill, so the invoice and the WhatsApp bill can show
      // previous balance / new balance without any extra request. Prefer the server's final balance
      // minus this bill's due so the figure is never stale even if the customer list hasn't reloaded
      // yet (for example right after a khata payment cleared the balance to zero).
      const prevBalance = Number.isFinite(Number(sale.finalBalance))
        ? Math.max(0, Number(sale.finalBalance) - Number(sale.dueAmount || 0))
        : Number((selectedCustomer && selectedCustomer.balance) || 0);
      // Keep the customer on the bill after a completed sale, whether or not udhar was left. Dropping them
      // back to Walk-in meant the next bill for the same person went nowhere near their khata.
      const keepCustomerId = customerId !== 'cus_walkin' ? customerId : null;
      setReceipt({ ...sale, previousBalance: prevBalance, customerNameAtBilling: (selectedCustomer && selectedCustomer.name) || (customerId === 'cus_walkin' ? walkInName.trim() : '') });
      // Every bill for a named customer lands on their khata straight away, product names included,
      // instead of only the ones that left udhar.
      if (keepCustomerId) showSaleInProfile(sale, prevBalance);
      if (keepCustomerId) setKhataAfterReceipt(true);
      resetSale({ keepCustomerId });
      setMessage(warnNoStock
        ? t('saleCompleteMessage') + ' â€” ' + (LANG === 'ur'
          ? 'Ø§Ù† Ú†ÛŒØ²ÙˆÚº Ú©Ø§ stock Ø¯Ø±Ø¬ Ù†ÛÛŒÚº ØªÚ¾Ø§Û” Settings â†’ Stock Ø³Û’ stock Ù„Ú¯Ø§ Ù„ÛŒÚºÛ”'
          : 'Stock was not set for some items. Please enter their stock in Settings -> Stock.')
        : t('saleCompleteMessage'));
      // The save response already carries the saved invoice, so the screen is patched from it here
      // rather than pulling the whole store down again. A full /api/bootstrap fetch after every bill
      // was a second round trip the cashier waited through before the next one could start.
      applySale(response);
      if (keepCustomerId) setProfileTick(n => n + 1);
      // The low-stock list and the day's totals are not part of the save response, so pull them in the
      // background a moment later. It is deliberately not awaited: the cashier already has the receipt
      // and can start the next bill while this runs, and the dashboards reload themselves on open.
      setTimeout(() => { if (typeof refresh === 'function') refresh(); }, 1200);
    } catch (err) {
      if (!navigator.onLine || /fetch/i.test(err.message)) {
        const queued = loadJson(queueKey, []);
        saveJson(queueKey, [...queued, payload]);
        setReceipt({
          offlineDraft: true,
          invoiceNo: 'OFFLINE-' + Date.now().toString().slice(-5),
          createdAt: new Date().toISOString(),
          createdBy: (data.user && (data.user.displayName || data.user.name)) || '',
          createdByName: (data.user && (data.user.displayName || data.user.name)) || '',
          customerId,
          paymentType,
          source: 'offline',
          items: billItems.map(item => ({ productId: item.productId, name: item.name, sku: item.sku || '', unit: item.unit, qty: Number(item.qty), price: Number(item.price), cost: 0, manual: !item.productId })),
          subtotal: Math.round(subtotal),
          discount: combinedD,
          additionalDiscount: extraD,
          tax: 0,
          taxRate: 0,
          total,
          paidAmount: isCredit ? paidNow : total,
          dueAmount: isCredit ? dueAmount : 0,
          reference: reference.trim(),
          delivery: null,
          returnStatus: 'none'
        });
        resetSale();
        setOnline(false);
        // The offline receipt is built and shown on exactly the same path as an online one, so it
        // must print the same way too. Without this the cashier got the bill on screen but the
        // printer stayed silent whenever the request could not reach the server.
        if (printAfter || printerCfg.autoPrint) schedulePrint();
        setMessage(LANG === 'ur'
          ? 'Ø¢Ù Ù„Ø§Ø¦Ù† Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û” Ø±Ø³ÛŒØ¯ Ù†ÛŒÚ†Û’ Ù¾Ø±Ù†Ù¹ Ú©Ø±ÛŒÚº - Ø§Ù†Ù¹Ø±Ù†ÛŒÙ¹ Ø¢Ù†Û’ Ù¾Ø± Ø³ÛŒÙ„ Ø®ÙˆØ¯ Ø¨Ø®ÙˆØ¯ Ø³Ù†Ú© ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯ÛŒÛ”'
          : 'Saved OFFLINE. Receipt printed below - sale will sync automatically when internet returns.');
      } else {
        // The save was refused, so the instant receipt that went up is now a bill that does not exist.
        // Take it back down and leave the cart standing so the cashier can fix it and try again. The
        // offline branch above swaps in a real OFFLINE receipt, so only this path needs to clear it.
        setReceipt(null);
        setMessage(friendlyError(err));
      }
    } finally {
      chargingRef.current = false;
      setCharging(false);
    }
  }

  const chargeRef = React.useRef(null);
  chargeRef.current = () => charge(false);

  // Printing the receipt modal where it sits was the reason the printer kept getting a blank sheet: the
  // modal is a portal inside a fixed, scrollable overlay, and phones and tablets snapshot the page
  // before it is laid out. So the finished receipt is copied into a dedicated #print-root that sits
  // outside the app, the copy is what gets printed, and the on-screen modal is left alone.
  function schedulePrint() {
    let waited = 0;
    (function printWhenReady() {
      const node = document.querySelector('.receipt-modal .receipt');
      const printRoot = document.getElementById('print-root');
      if (node && printRoot) {
        printRoot.innerHTML = '';
        const copy = node.cloneNode(true);
        copy.removeAttribute('style');
        printRoot.appendChild(copy);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          window.print();
          setTimeout(() => { printRoot.innerHTML = ''; }, 1000);
        }));
        return;
      }
      if (waited >= 30) {
        window.print();
        return;
      }
      waited += 1;
      setTimeout(printWhenReady, 16);
    })();
  }

  // Put the just-completed bill into the on-screen khata immediately. The ledger is still refetched
  // in the background for accuracy, but the new transaction is visible without waiting for it.
  function showSaleInProfile(sale, prevBalance) {
    const paid = Math.round(Number(sale.paidAmount) || 0);
    const due = Math.max(0, Math.round(Number(sale.total) || 0) - paid);
    setProfile(old => {
      const base = old || {};
      const entry = {
        type: 'sale',
        id: sale.id,
        at: sale.createdAt,
        invoiceNo: sale.invoiceNo,
        amount: sale.total,
        paidAtBilling: paid,
        paidInFull: due <= 0,
        udharAdded: due,
        balanceBefore: prevBalance,
        balanceAfter: prevBalance + due,
        products: (sale.items || []).map(item => `${item.name} x${item.qty}`).join(', '),
        items: (sale.items || []).map(item => ({
          name: item.name,
          sku: item.sku || '',
          qty: Number(item.qty) || 0,
          unit: item.unit || 'pcs',
          price: Number(item.price) || 0,
          amount: Math.round((Number(item.price) || 0) * (Number(item.qty) || 0))
        })),
        createdBy: sale.createdByName || ''
      };
      return {
        ...base,
        entries: [entry, ...(base.entries || [])],
        balanceAfter: Object.assign({}, base.balanceAfter, { [entry.id]: entry.balanceAfter }),
        balanceBefore: Object.assign({}, base.balanceBefore, { [entry.id]: entry.balanceBefore })
      };
    });
  }

  function addFromCode(code) {
    const target = barcodeMap[String(code).toLowerCase().trim()];
    if (target) {
      addProduct(target);
      setQuery('');
      setSearchTerm('');
      setSearchOpen(false);
      setSearchIndex(-1);
    } else {
      setQuery(String(code));
      setSearchTerm(String(code));
      setSearchOpen(true);
      flash(LANG === 'ur' ? `${code} Ù†ÛÛŒÚº Ù…Ù„ÛŒÛ”` : `${code} not found.`);
    }
  }

  function onScanCode(code) {
    setCameraOpen(false);
    addFromCode(code);
  }


  function setChargeField(key, value) {
    setExtraCharge(c => ({ ...c, [key]: value }));
  }

  function clearCharge() {
    setExtraCharge({ title: '', qty: '1', amount: '' });
    flash(LANG === 'ur' ? 'Ø§Ø¶Ø§ÙÛŒ Ú†Ø§Ø±Ø¬ ØµØ§Ù Ú©Ø± Ø¯ÛŒØ§ Ú¯ÛŒØ§Û”' : 'Extra charge cleared.');
  }

  function currentBillPreview() {
    return {
      invoiceNo: t('pendingInvoice'),
      at: Date.now(),
      createdAt: new Date().toISOString(),
      customerName: (selectedCustomer && selectedCustomer.name) || (customerId === 'cus_walkin' ? walkInName.trim() : ''),
      customerNameAtBilling: (selectedCustomer && selectedCustomer.name) || (customerId === 'cus_walkin' ? walkInName.trim() : ''),
      items: billItems.map(item => ({ name: item.name, qty: item.qty, unit: item.unit, price: item.price })),
      subtotal: Math.round(subtotal),
      discount: combinedD,
      total,
      amount: total,
      paidAmount: paidNow,
      paidAtBilling: paidNow,
      // So a pending bill can still show previous balance -> new balance when it is shared.
      previousBalance: Number((selectedCustomer && selectedCustomer.balance) || 0)
    };
  }

  useEffect(() => {
    syncQueuedSales();
    const timer = setInterval(syncQueuedSales, 15000);
    return () => clearInterval(timer);
  }, [client]);

  useEffect(() => {
    if (!cart.length) return;
    const scroller = billRef.current ? billRef.current.querySelector('.bill-scroller') : null;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [cart.length]);

  // Keep the open bill on the device, so changing tab and coming back never loses a half-entered sale.
  useEffect(() => {
    saveJson(posDraftKey, { cart, customerId, walkInName, paymentType, receivedInput, discount, additionalDiscount, reference, extraCharge });
  }, [cart, customerId, walkInName, paymentType, receivedInput, discount, additionalDiscount, reference, extraCharge]);

  useEffect(() => {
    let buffer = '';
    let bufferTimer = null;
    function handleKey(e) {
      if (e.key === 'F2') {
        e.preventDefault();
        if (cart.length && !receipt && !cameraOpen) chargeRef.current();
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        if (searchRef.current) searchRef.current.focus();
        return;
      }
      const active = document.activeElement;
      if (active && active.tagName && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        if (buffer.length >= 4) {
          const code = buffer.toLowerCase();
          buffer = '';
          addFromCode(code);
        }
        return;
      }
      if (e.key.length !== 1) return;
      buffer += String(e.key).toLowerCase();
      if (bufferTimer) clearTimeout(bufferTimer);
      bufferTimer = setTimeout(() => { buffer = ''; }, 120);
    }
    window.addEventListener('keydown', handleKey);
    return () => { window.removeEventListener('keydown', handleKey); if (bufferTimer) clearTimeout(bufferTimer); };
  }, [cart, receipt, cameraOpen, barcodeMap, client]);

  function handleSearchKey(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!shown.length) return;
      setSearchIndex(i => (i + 1) % shown.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown.length) return;
      setSearchIndex(i => (i - 1 + shown.length) % shown.length);
    } else if (e.key === 'Enter') {
      // A handheld scanner types the code and then Enter into whatever box has focus. After a product
      // was picked, focus sits in this search box, so the old "only add when an arrow-key row is
      // selected" rule made every scan after the first one do nothing. The typed value is read from the
      // input itself (not from React state, which may still be one keystroke behind), and an exact
      // barcode/SKU match or a single search result is added straight away.
      const typed = String((e.target && e.target.value) || '').trim().toLowerCase();
      if (typed) {
        const exact = barcodeMap[typed] || activeProducts.find(product => String(product.name || '').trim().toLowerCase() === typed) || null;
        const matches = exact ? [exact] : activeProducts.filter(product =>
          `${product.name || ''} ${product.sku || ''} ${product.barcode || ''} ${product.category || ''} ${product.nameUrdu || ''} ${product.urduName || ''}`.toLowerCase().includes(typed));
        // An exact barcode/SKU scan always wins over a row that was only highlighted with the arrows,
        // so scanning after picking a product never adds the old highlighted row by mistake.
        const pick = exact
          || (searchIndex >= 0 && shown[searchIndex])
          || (matches.length === 1 ? matches[0] : null)
          || (shown.length === 1 ? shown[0] : null);
        if (pick) {
          e.preventDefault();
          addFromSearch(pick, { qty: quickQty || 1, price: quickPrice, uom: quickUom });
          return;
        }
      }
      setSearchOpen(false);
    } else if (e.key === 'Escape') {
      setSearchOpen(false);
    }
  }

  function handleCustomerKey(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!customers.length) return;
      setCustomerIdx(i => (i + 1) % customers.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!customers.length) return;
      setCustomerIdx(i => (i - 1 + customers.length) % customers.length);
    } else if (e.key === 'Enter') {
      if (customerOpen && customerIdx >= 0 && customers[customerIdx]) {
        e.preventDefault();
        selectCustomer(customers[customerIdx]);
      } else if (customerOpen && canAddTypedCustomer) {
        // Enter on a name nobody matches means "create this customer", which is what the cashier
        // typing a new name into the box intends.
        e.preventDefault();
        setNewCustomerOpen(true);
        setCustomerOpen(false);
      }
    } else if (e.key === 'Escape') {
      setCustomerOpen(false);
    }
  }

  function renderBillRow(item, index) {
    const product = item.productId ? activeProducts.find(p => p.id === item.productId) : null;
    const priceNum = Number(item.price) || 0;
    const amt = item.mode === 'amt' ? (Number(item.amount) || 0) : round3(priceNum * (Number(item.qty) || 0));
    const low = product && Number(item.qty) > Number(product.stock || 0);
    const step = isWeightUnit(item.unit) ? 0.25 : 1;
    const selected = focusIndex === index;
    return h('div', {
      className: 'bill-row' + (low ? ' low-stock' : '') + (selected ? ' hover' : ''),
      key: `${item.productId || item.name}-${index}`,
      onMouseEnter: () => setFocusIndex(index),
      onMouseLeave: () => setFocusIndex(current => (current === index ? -1 : current))
    },
      h('div', { className: 'bill-product' },
        h('strong', null, item.name),
        item.sku ? h('small', null, item.sku) : null,
        low && h('span', { className: 'low-badge' }, t('lowBadge'))),
      h('div', { className: 'bill-qty' },
        h('button', { className: 'step-btn', title: t('removeLabel'), onClick: () => changeQty(index, -step) }, 'âˆ’'),
        item.mode === 'qty'
          ? h('input', { type: 'number', min: '0', step: isWeightUnit(item.unit) ? '0.25' : '1', value: item.qty, title: t('quantityWord'), onChange: e => setLineQty(index, e.target.value) })
          : h('input', { type: 'number', min: '0', step: 'any', value: Number(item.amount) || 0, title: t('amountWord'), onChange: e => setLineAmount(index, e.target.value) }),
        h('button', { className: 'step-btn', title: t('addLabel'), onClick: () => changeQty(index, step) }, '+'),
        h('button', { className: 'mode-btn', title: item.mode === 'qty' ? t('amountWord') : t('quantityWord') + ' mode', onClick: () => toggleLineMode(index) }, item.mode === 'qty' ? 'Qty' : 'Rs')),
      h('div', { className: 'bill-uom' },
        h('select', { className: 'bill-uom-select', value: item.unit || 'pcs', title: t('unitLabelWord'), onChange: e => setLineUnit(index, e.target.value) },
          !UNITS.some(unit => unit.value === item.unit) && item.unit
            ? h('option', { key: 'custom', value: item.unit }, item.unit)
            : null,
          // Only units this product actually declares, plus its own base unit, so the rate and stock
          // stay honest.
          unitsForBase(item.productUnit, product).map(unit => h('option', { key: unit.value, value: unit.value }, LANG === 'ur' ? unit.urdu : unit.en)))),
      h('div', { className: 'bill-rate' },
        h('input', { className: 'bill-rate-input', type: 'number', min: '0', step: 'any', value: priceNum, title: t('rateLabel'), onChange: e => setLinePrice(index, e.target.value) }),
        // Visible beside the rate, so it is never a guess whether the typed number is per item or
        // per pack.
        h('small', { className: 'bill-rate-unit' }, `/${rateBasisLabel(item, product)}`)),
      h('span', { className: 'bill-total' }, money(amt)),
      h('button', { className: 'bill-remove', title: t('removeLabel'), 'aria-label': t('removeLabel'), onClick: () => removeLine(index) }, 'Ã—'));
  }

  function renderCustomerPanel() {
    return h('div', null,
      h('div', { className: 'checkout-title' }, h('h3', null, t('customerLabelShort'))),
      h('div', { className: 'customer-combobox' },
        h('input', { ref: customerInputRef, value: customerSearch, onFocus: () => setCustomerOpen(Boolean(customerSearch.trim())), onChange: e => { setCustomerSearch(e.target.value); setCustomerOpen(true); setCustomerIdx(-1); setCustomerHover(-1); }, onKeyDown: handleCustomerKey, placeholder: t('selectCustomerPh'), autoComplete: 'off' }),
        customerOpen && h('div', { className: 'search-dropdown customer-dropdown', onMouseLeave: () => setCustomerHover(-1) },
          h('button', { className: 'search-item walkin-item', onClick: () => selectCustomer({ id: 'cus_walkin', name: t('walkInCustomer') }) },
            h('span', { className: 'search-item-name' }, t('walkInCustomer'))),
          customers.map((customer, index) => h('button', { key: customer.id, className: 'search-item' + (index === customerIdx ? ' active' : '') + (index === customerHover ? ' hover' : ''), onMouseEnter: () => setCustomerHover(index), onClick: () => selectCustomer(customer) },
            h('span', { className: 'search-item-name' }, customer.name),
            h('span', { className: 'search-item-meta' }, customer.phone || ''),
            Number(customer.balance) > 0 ? h('span', { className: 'search-item-price' }, `${t('udharBadge')} ${money(customer.balance)}`) : null)),
          // A customer the shop has never served before is the normal case at the counter, so it is
          // one tap away instead of a trip to the customers page mid-bill.
          canAddTypedCustomer && h('button', {
            className: 'search-item add-customer-item',
            onClick: () => { setNewCustomerOpen(true); setCustomerOpen(false); }
          },
            h('span', { className: 'search-item-name' }, `+ ${t('addNewCustomer')} "${typedName}"`),
            h('span', { className: 'search-item-meta' }, t('addCustomerHelp'))))),
      customerId !== 'cus_walkin' && selectedCustomer && h('div', { className: 'customer-balance' },
        h('span', null, t('balanceForCustomer')),
        h('strong', { style: Number(selectedCustomer.balance) > 0 ? { color: '#c0392b' } : { color: '#267152' } }, money(selectedCustomer.balance)),
        h('button', { className: 'secondary small khata-btn pos-khata-btn', title: t('openKhataHelp'), onClick: () => setKhataOpen(true) }, t('openKhata')),
        (() => {
          if (!selectedCustomer.phone) return h('span', { className: 'wa-na small' }, t('noWhatsapp'));
          if (!billForShare) return null;
          return h('button', { className: 'secondary small wa-btn pos-khata-wa', title: t('whatsappSendHelp'), onClick: () => shareBillAsImage(billForShare, data.settings, selectedCustomer, setMessage) }, t('whatsappBill'));
        })()));
  }

  function renderCustomerProfile() {
    if (!customerId || customerId === 'cus_walkin' || !selectedCustomer) return null;
    const entries = (profile && profile.entries) || [];
    const sales = entries.filter(entry => entry.type === 'sale');
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const recent = sales.filter(entry => new Date(entry.at) >= sixMonthsAgo);
    const byMonth = {};
    recent.forEach(sale => {
      const key = toDateInputValue(sale.at).slice(0, 7);
      (byMonth[key] = byMonth[key] || []).push(sale);
    });
    const monthKeys = Object.keys(byMonth).sort().reverse();

    function profileSaleRow(sale) {
      // Same rule as the rest of the POS: an old bill can only be re-sent while something is still owed.
      const customerOwes = Number((selectedCustomer && selectedCustomer.balance) || 0) > 0;
      const waBtn = selectedCustomer && selectedCustomer.phone && customerOwes
        ? h('button', { className: 'wa-btn', onClick: () => shareBillAsImage(withPrevBalance(ledgerEntryToBill(sale, selectedCustomer)), data.settings, selectedCustomer, setMessage) }, t('whatsappBill'))
        : (selectedCustomer && selectedCustomer.phone ? null : h('span', { className: 'wa-na' }, t('noWhatsapp')));
      // Reprinting a past bill works whether or not anything is still owed, so it is always offered.
      const printBtn = h('button', { className: 'secondary small', onClick: () => printBillImage(withPrevBalance(ledgerEntryToBill(sale, selectedCustomer)), data.settings, selectedCustomer, setMessage) }, t('printBill'));
      return h('div', { className: 'cust-sale', key: sale.id },
        h('div', { className: 'cust-sale-meta' },
          h('strong', null, sale.invoiceNo),
          h('span', null, new Date(sale.at).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))),
        (sale.items || []).map((item, idx) => h('div', { className: 'cust-item-row', key: idx },
          h('span', { className: 'cust-item-name' }, `${item.name} Ã—${item.qty}${item.unit ? ' ' + unitLabel(item.unit) : ''}`),
          h('span', { className: 'cust-item-amt' }, money(item.amount || item.price * item.qty)))),
        h('div', { className: 'cust-sale-foot' },
          h('strong', null, `${t('totalWord')}: ${money(sale.amount)}`),
          printBtn,
          waBtn));
    }

    function profileMonth(monthKey) {
      return h('div', { className: 'cust-month', key: monthKey },
        h('div', { className: 'cust-month-head' },
          h('strong', null, new Date(monthKey + '-01').toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })),
          h('span', null, `${byMonth[monthKey].length} ${t('billWord')}`)),
        byMonth[monthKey].map(profileSaleRow));
    }

    return h('div', { className: 'cust-profile' },
      h('div', { className: 'cust-profile-head' },
        h('span', { className: 'avatar' }, initialsOf(selectedCustomer.name)),
        h('div', { className: 'cust-profile-id' },
          h('strong', null, selectedCustomer.name),
          h('small', null, `#${selectedCustomer.id}`)),
        h('span', { className: `badge ${Number(selectedCustomer.balance) > 0 ? 'warning' : 'success'}` },
          Number(selectedCustomer.balance) > 0 ? `${t('udharBadge')} ${money(selectedCustomer.balance)}` : t('clearBadge'))),
      monthKeys.length === 0
        ? h('p', { className: 'profile-empty' }, !profile
          ? (LANG === 'ur' ? 'Ú©Ú¾Ø§ØªØ§ Ù„ÙˆÚˆ ÛÙˆ Ø±ÛØ§ ÛÛ’â€¦' : 'Loading their khata...')
          : (LANG === 'ur' ? 'Ù¾Ú†Ú¾Ù„Û’ 6 Ù…Ø§Û Ù…ÛŒÚº Ø§ÙØ¯Ú¾Ø§Ø± Ù†ÛÛŒÚºÛ”' : 'No udhaar in the last 6 months.'))
        : h('div', { className: 'cust-months' }, monthKeys.map(profileMonth)));
  }

  function renderPaymentPanel() {
    return h('div', null,
      h('div', { className: 'checkout-title' }, h('h3', null, t('paymentLabel'))),
      h('div', { className: 'pay-options' },
        ['Cash', 'Card', 'Credit', 'Partial'].map(type => h('button', { key: type, className: 'pay-option' + (paymentType === type ? ' active' : ''), onClick: () => { setPaymentType(type); if (type === 'Cash') setReceivedInput(''); } }, paymentMethodLabel(type)))),
      h('div', { className: 'received-row' },
        h('label', null, t('amountReceived')),
        h('input', { type: 'number', min: '0', step: 'any', value: receivedInput, onChange: e => setReceivedInput(e.target.value), placeholder: isCredit ? '0' : String(total) }),
        isCredit && h('button', { className: 'secondary small', onClick: () => setReceivedInput(String(total)) }, t('full')),
        isCredit && h('button', { className: 'secondary small', onClick: () => setReceivedInput('0') }, t('none'))),
      isCredit && dueAmount > 0 && (!selectedCustomer || customerId === 'cus_walkin') && h('div', { className: 'notice danger', style: { margin: '8px 0 0' } }, t('selectCustomerForUdhar')));
  }

  function renderDiscountPanel() {
    return h('div', null,
      h('div', { className: 'checkout-title' }, h('h3', null, t('discountOn'))),
      h('div', { className: 'discount-fields' },
        h('label', null, t('discount')),
        h('input', { type: 'number', min: '0', step: 'any', value: discount, onChange: e => setDiscount(e.target.value) }),
        h('label', null, t('additionalDiscount')),
        h('input', { type: 'number', min: '0', step: 'any', value: additionalDiscount, onChange: e => setAdditionalDiscount(e.target.value) })));
  }

  function renderSummaryPanel() {
    return h('div', null,
      h('div', { className: 'checkout-title' }, h('h3', null, t('grandTotalLabel'))),
      h('div', { className: 'summary-rows' },
        h('div', { className: 'summary-row' }, h('span', null, t('totalQtyLabel')), h('strong', null, totalQty)),
        h('div', { className: 'summary-row' }, h('span', null, t('totalPacksLabel')), h('strong', null, totalPacks ? totalPacks : 'â€”')),
        h('div', { className: 'summary-row' }, h('span', null, t('subtotal')), h('strong', null, money(subtotal))),
        mainD > 0 && h('div', { className: 'summary-row discount' }, h('span', null, t('discountOn')), h('strong', null, '- ' + money(mainD))),
        extraD > 0 && h('div', { className: 'summary-row discount' }, h('span', null, t('additionalDiscount')), h('strong', null, '- ' + money(extraD))),
        h('div', { className: 'summary-row grand' }, h('span', null, t('grandTotalLabel')), h('strong', null, money(total))),
        h('div', { className: 'summary-row' }, h('span', null, t('amountReceived')), h('strong', null, money(paidNow))),
        isCredit && dueAmount > 0
          ? h('div', { className: 'summary-row due' }, h('span', null, t('udharRemaining')), h('strong', null, money(dueAmount)))
          : h('div', { className: 'summary-row change' }, h('span', null, t('changeLabel')), h('strong', null, money(changeAmount)))));
  }

  function confirmNewSale() {
    if (!cart.length) { resetSale(); return; }
    askConfirm(LANG === 'ur' ? 'Ù†Ø¦ÛŒ Ø³ÛŒÙ„ Ø´Ø±ÙˆØ¹ Ú©Ø±ÛŒÚºØŸ Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù„ ØµØ§Ù ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”' : t('newSaleConfirm'))
      .then(ok => { if (ok) resetSale(); });
  }

  function confirmCancelSale() {
    if (!cart.length) return;
    askConfirm(LANG === 'ur' ? 'Ù…ÙˆØ¬ÙˆØ¯Û Ø¨Ù„ Ù…Ù†Ø³ÙˆØ® Ú©Ø±ÛŒÚºØŸ Ø¢Ø¦Ù¹Ù…Ø² ØµØ§Ù ÛÙˆ Ø¬Ø§Ø¦ÛŒÚº Ú¯Û’Û”' : t('cancelSaleConfirm'))
      .then(ok => { if (ok) resetSale(); });
  }

  const cameraGlyph = h('svg', { className: 'icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round' },
    h('path', { d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }),
    h('circle', { cx: '12', cy: '13', r: '4' }));

  const invoiceHeader = h('section', { className: 'invoice-header' },
    h('div', { className: 'inv-block' }, h('label', null, t('voucherNo')), h('div', { className: 'inv-value voucher-pending' }, t('pendingInvoice'))),
        h('div', { className: 'inv-block inv-customer' }, h('label', null, t('customerLabelShort')), h('div', { className: 'inv-value' }, selectedCustomer ? selectedCustomer.name : (walkInName.trim() || t('walkInCustomer')))),
    h('div', { className: 'inv-block' }, h('label', null, t('dateLabel')), h('div', { className: 'inv-value' }, new Date().toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' }))),
    h('div', { className: 'inv-block' }, h('label', null, t('paymentTerms')),
      h('select', { value: paymentType, onChange: e => { setPaymentType(e.target.value); if (e.target.value === 'Cash') setReceivedInput(''); } },
        ['Cash', 'Card', 'Credit', 'Partial'].map(type => h('option', { key: type, value: type }, paymentMethodLabel(type))))),
    h('div', { className: 'inv-block inv-reference' }, h('label', null, t('referenceLabel')),
      h('input', { value: reference, onChange: e => setReference(e.target.value), placeholder: '#' })));

  const quickRefs = [searchRef, quickQtyRef, quickScanRef, quickUomRef, quickPriceRef, quickAddRef];
  function handleQuickNav(e, idx) {
    if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      const n = quickRefs[idx - 1] && quickRefs[idx - 1].current;
      if (n && n.focus) { n.focus(); if (n.select) n.select(); }
    } else if (e.key === 'ArrowRight' && idx < quickRefs.length - 1) {
      e.preventDefault();
      const n = quickRefs[idx + 1] && quickRefs[idx + 1].current;
      if (n && n.focus) { n.focus(); if (n.select) n.select(); }
    }
  }
  function addQuickSelected() {
    if (selectedSearchProduct) addFromSearch(selectedSearchProduct, { qty: quickQty || 1, price: quickPrice, uom: quickUom });
    else if (searchRef.current) searchRef.current.focus();
  }
  const quickUomOptions = selectedSearchProduct ? unitsForBase(selectedSearchProduct.unit || 'pcs') : UNITS;

  const searchSection = h('section', { className: 'search-section pos-panel' },
    h('div', { className: 'search-row search-row-6' },
        h('div', { className: 'search' },
          h('input', { ref: searchRef, autoFocus: true, value: query, onChange: e => {
            const typed = e.target.value;
            const shouldComplete = !skipCompletionRef.current;
            skipCompletionRef.current = false;
            setQuery(typed);
            setSearchTerm(typed);
            setSearchOpen(true);
            setSearchIndex(-1);
            setSearchHover(-1);
            const exactCode = barcodeMap[typed.trim().toLowerCase()];
            const pick = exactCode || !shouldComplete ? null : productWordMatch(activeProducts, typed);
            if (pick && String(pick.name || '').toLowerCase() !== typed.trim().toLowerCase()) {
              const completed = String(pick.name || '');
              const matches = activeProducts.filter(product => productSearchText(product).includes(typed.trim().toLowerCase()));
              const matchIndex = matches.findIndex(product => product.id === pick.id);
              setQuery(completed);
              setSearchIndex(matchIndex >= 0 ? matchIndex : 0);
              requestAnimationFrame(() => {
                const input = searchRef.current;
                if (input && input.value === completed) input.setSelectionRange(typed.length, completed.length);
              });
            }
          }, onFocus: () => setSearchOpen(true), onKeyDown: e => {
            if (e.key === 'Backspace' || e.key === 'Delete') skipCompletionRef.current = true;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { handleQuickNav(e, 0); if (e.defaultPrevented) return; }
            handleSearchKey(e);
          }, onKeyUp: e => { if (e.key === 'Backspace' || e.key === 'Delete') skipCompletionRef.current = false; }, placeholder: t('searchPlaceholder'), autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false })),
      h('input', { ref: quickQtyRef, type: 'number', min: '0', step: 'any', className: 'search-quick-input search-quick-qty', title: t('qtyShort'), placeholder: t('qtyShort'), value: quickQty, onChange: e => setQuickQty(e.target.value), onKeyDown: e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') handleQuickNav(e, 1); if (e.key === 'Enter' && selectedSearchProduct) { e.preventDefault(); addQuickSelected(); } } }),
      h('button', { ref: quickScanRef, className: 'secondary icon-btn search-quick-scan', title: t('scanCamera'), onClick: () => setCameraOpen(true), onKeyDown: e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') handleQuickNav(e, 2); } }, cameraGlyph),
      h('select', { ref: quickUomRef, className: 'search-quick-input search-quick-select', title: t('unitLabelWord'), value: quickUom, onChange: e => { const next = e.target.value; setQuickUom(next); if (selectedSearchProduct) { const base = selectedSearchProduct.unit || next; const basePrice = Number(selectedSearchProduct.price) || 0; setQuickPrice(basePrice > 0 ? String(rateForUnit(basePrice, next, base, selectedSearchProduct)) : quickPrice); } }, onKeyDown: e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') handleQuickNav(e, 3); if (e.key === 'Enter' && selectedSearchProduct) { e.preventDefault(); addQuickSelected(); } } },
        quickUomOptions.map(unit => h('option', { key: unit.value, value: unit.value }, unitLabel(unit.value)))),
      h('input', { ref: quickPriceRef, type: 'number', min: '0', step: 'any', className: 'search-quick-input', title: t('rateLabel'), placeholder: t('rateLabel'), value: quickPrice, onChange: e => setQuickPrice(e.target.value), onKeyDown: e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') handleQuickNav(e, 4); if (e.key === 'Enter' && selectedSearchProduct) { e.preventDefault(); addQuickSelected(); } } }),
      h('button', { ref: quickAddRef, className: 'secondary search-quick-add', onClick: () => { if (selectedSearchProduct) addQuickSelected(); else setManualOpen(v => !v); }, onKeyDown: e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') handleQuickNav(e, 5); if (e.key === 'Enter' && !selectedSearchProduct) { e.preventDefault(); setManualOpen(v => !v); } } }, selectedSearchProduct ? t('add') : t('looseItem'))),
    searchOpen && shown.length ? h('div', { className: 'search-dropdown', onMouseLeave: () => setSearchHover(-1) },
      shown.map((product, index) => h('div', { key: product.id, className: 'search-item' + (index === searchIndex ? ' active' : '') + (index === searchHover ? ' hover' : ''), onMouseEnter: () => setSearchHover(index), onClick: () => addFromSearch(product) },
        h('div', { className: 'search-item-top' },
          h('span', { className: 'search-item-name' }, product.name),
          h('span', { className: 'search-item-meta' }, `${product.sku ? product.sku + ' Â· ' : ''}${product.stock} ${unitLabel(product.unit)}`),
          // The rate is always shown with the unit it is for, and with the size of that unit when the product
          // packs more than one base unit into it.
          h('span', { className: 'search-item-price' }, `${money(product.price)}/${rateBasisLabel({ unit: product.unit }, product)}`)),
        h('div', { className: 'search-item-actions' },
          h('span', { className: 'qty-preset-label' }, t('qtyAdd')),
          [isWeightUnit(product.unit) ? 0.5 : 1, isWeightUnit(product.unit) ? 1 : 2, isWeightUnit(product.unit) ? 2 : 5].map(qty =>
            h('button', { key: qty, className: 'qty-preset', onClick: e => { e.stopPropagation(); addProductQty(product, qty); } }, `${qty}${isWeightUnit(product.unit) ? unitLabel(product.unit) : ''}`)),
          h('button', { className: 'qty-preset add-one', onClick: e => { e.stopPropagation(); addFromSearch(product); } }, t('add'))))))
      : searchOpen && q && h('div', { className: 'search-dropdown' }, h('div', { className: 'search-empty' }, t('noMatchingProducts'))),
    manualOpen && h('form', { className: 'manual-form', onSubmit: addManualItem },
      h('input', { value: manual.name, onChange: e => setManual({ ...manual, name: e.target.value }), placeholder: t('productName'), required: true }),
      h('input', { type: 'number', min: '0', step: 'any', value: manual.price, onChange: e => setManual({ ...manual, price: e.target.value }), placeholder: `${t('ratePer')} ${unitLabel(manual.unit)}`, required: true }),
      h('input', { type: 'number', min: '0', step: 'any', value: manual.qty, onChange: e => setManual({ ...manual, qty: e.target.value }), placeholder: t('weightQty'), required: true }),
      h('input', { type: 'text', list: 'pos-manual-unit-list', value: manual.unit, onChange: e => setManual({ ...manual, unit: e.target.value }), placeholder: t('unitLabelWord') }),
      h('datalist', { id: 'pos-manual-unit-list' }, MANUAL_UNIT_SUGGESTIONS.map(unit => h('option', { key: unit, value: unit }))),
      h('button', { className: 'primary', type: 'submit' }, t('add'))));

  const chargeRow = chargeLine ? h('div', { className: 'bill-row charge-row' },
    h('div', { className: 'bill-product' }, h('strong', null, chargeLine.name), h('small', null, t('extraCharge'))),
    h('div', { className: 'bill-qty' }, h('input', { type: 'number', min: '0', step: 'any', value: extraCharge.qty, title: t('quantityWord'), onChange: e => setChargeField('qty', e.target.value) })),
    h('div', { className: 'bill-uom' }),
    h('div', { className: 'bill-rate' }, h('input', { className: 'bill-rate-input', type: 'number', min: '0', step: 'any', value: chargeLine.price, title: t('rateLabel'), onChange: e => setChargeField('amount', String(round3(Number(e.target.value) * chargeQtyDisplay))) })),
    h('span', { className: 'bill-total' }, money(chargeAmount)),
    h('button', { className: 'bill-remove', title: t('removeLabel'), 'aria-label': t('removeLabel'), onClick: clearCharge }, '\u00d7')) : null;

  const billSection = h('section', { className: 'bill-section pos-panel', ref: billRef },
    h('div', { className: 'panel-head bill-head' },
      h('div', null, h('h2', null, t('currentInvoice')), h('p', null, `${billItems.length} ${t('itemsShort')}`)),
      h(Badge, { tone: online ? 'success' : 'warning' }, online ? t('synced') : `${loadJson(queueKey, []).length} ${t('queued')}`)),
    billItems.length ? h('div', { className: 'bill-scroller' }, h('div', { className: 'bill-grid' },
      h('div', { className: 'bill-grid-head' },
        ...[h('span', { key: 'p' }, t('hProduct')), h('span', { key: 'q' }, t('qtyShort')), h('span', { key: 'u' }, t('unitLabelWord')), h('span', { key: 'r' }, t('rateLabel')), h('span', { key: 't' }, t('totalWord')), h('span', { key: 'x' }, '')]),
      ...cart.map((item, index) => renderBillRow(item, index)),
      chargeRow))
      : h('div', { className: 'empty bill-empty' }, h('h3', null, t('cartEmpty')), h('p', null, t('scanOrSelect'))));

  const chargeSection = h('section', { className: 'delivery-section pos-panel' },
    h('div', { className: 'panel-head' },
      h('div', null, h('h2', null, t('extraCharge')), h('p', null, t('extraChargeNote'))),
      hasCharge && h('button', { className: 'secondary small delivery-clear', onClick: clearCharge }, t('clearCharge'))),
    h('div', { className: 'delivery-grid charge-grid' },
      h('div', { className: 'delivery-field' },
        h('label', null, t('chargeItemPh')),
        h('input', { value: extraCharge.title, onChange: e => setChargeField('title', e.target.value), placeholder: t('chargeItemPh'), maxLength: 80 })),
      h('div', { className: 'delivery-field' },
        h('label', null, t('quantityWord')),
        h('input', { type: 'number', min: '0', step: 'any', value: extraCharge.qty, onChange: e => setChargeField('qty', e.target.value), placeholder: t('qtyShort') })),
      h('div', { className: 'delivery-field' },
        h('label', null, t('amountWord')),
        h('input', { type: 'number', min: '0', step: 'any', value: extraCharge.amount, onChange: e => setChargeField('amount', e.target.value), placeholder: t('amountWord') })),
      h('div', { className: 'delivery-field charge-total-field' },
        h('label', null, t('chargeTotalLabel')),
        h('strong', { className: 'charge-total-value' }, money(chargeAmount)))));

  // Declared before checkoutSection because renderCustomerPanel() (used inside it) reads these.
  const canShareBill = customerId !== 'cus_walkin' && Boolean(selectedCustomer && selectedCustomer.phone);
  const currentBillForShare = canShareBill && cart.length ? currentBillPreview() : null;

  // When the cart is empty, fall back to the customer's most recent udhar bill so the WhatsApp
  // button stays useful right after selecting a customer from search.
  // Ledger rows come back newest first, so the newest sale is the first match, not the last.
  const lastProfileSale = ((profile && profile.entries) || []).filter(entry => entry.type === 'sale')[0];
  // The bill in the cart can always be sent. The fallback to the customer's last khata bill only exists
  // while something is actually owed: once the remaining is zero and the cart is empty there is no bill
  // left to send, so the WhatsApp bill button is not offered at all.
  const customerOwes = Number((selectedCustomer && selectedCustomer.balance) || 0) > 0;
  const billForShare = currentBillForShare || (canShareBill && customerOwes && lastProfileSale ? withPrevBalance(ledgerEntryToBill(lastProfileSale, selectedCustomer)) : null);


  const checkoutSection = h('section', { className: 'checkout-section pos-panel' },
    // The name that will be printed on this bill sits at the very top of the checkout column, so the
    // cashier can type a walk-in / manual udhar name before touching anything else. It shows on the
    // bill, the receipt and the WhatsApp picture.
    customerId === 'cus_walkin' && h('div', { className: 'walkin-name walkin-name-top' },
      h('label', null, t('walkInNameLabel')),
      h('input', { value: walkInName, onChange: e => setWalkInName(e.target.value), placeholder: t('walkInNamePh'), maxLength: 80, autoComplete: 'off' })),
    renderCustomerProfile(),
    h('div', { className: 'checkout-grid' },
      h('article', { className: 'checkout-panel customer-panel' }, renderCustomerPanel()),
      h('article', { className: 'checkout-panel payment-panel' }, renderPaymentPanel()),
      h('article', { className: 'checkout-panel discount-panel' }, renderDiscountPanel()),
      h('article', { className: 'checkout-panel summary-panel' }, renderSummaryPanel())));

  const actionsSection = h('section', { className: 'actions-section' },
    h('div', { className: 'actions-left' },
      h('button', { className: 'primary', onClick: confirmNewSale }, t('newSale')),
      billForShare && h('button', { className: 'secondary wa-btn pos-wa-btn', onClick: () => shareBillAsImage(billForShare, data.settings, selectedCustomer, setMessage) }, t('whatsappBill')),
      h('button', { className: 'secondary danger-btn', onClick: confirmCancelSale }, t('cancelSale')),
      go && h('button', { className: 'secondary', onClick: () => go('returns') }, t('revertBill'))),
    h('div', { className: 'actions-right' },
      h('button', { className: 'secondary', disabled: charging, onClick: previewSale }, t('printInvoice')),
      h('button', { className: 'primary', disabled: charging, onClick: () => charge(true) }, t('completeAndPrint')),
      h('button', { className: 'primary', disabled: charging, onClick: () => charge(false) }, t('completeSale'))));

  return h('div', { className: 'pos-page' },
    message && h('div', { className: 'notice pos-notice' }, message),
    h('main', { className: 'pos-layout' },
      invoiceHeader,
      searchSection,
      billSection,
      chargeSection,
      checkoutSection,
      actionsSection),
    receipt && h(ReceiptModal, { sale: receipt, customers: data.customers, settings: data.settings, onClose: () => {
      setReceipt(null);
      if (khataAfterReceipt) {
        setKhataAfterReceipt(false);
        setKhataOpen(true);
      }
    } }),
    cameraOpen && h(ScanCamera, { onCode: onScanCode, onClose: () => setCameraOpen(false) }),
    newCustomerOpen && h(QuickAddCustomerModal, {
      name: typedName,
      client,
      onSaved: created => {
        setNewCustomerOpen(false);
        // The new row joins the list on screen and is selected before anything else, so this customer's
        // name and balance fill the khata panel beside the search box straight away - and their products
        // and prices land in it as soon as the bill is completed - exactly like every other customer.
        // Waiting for the reload first left that panel blank in the meantime, which read as "nothing saved".
        if (typeof applyCustomer === 'function') applyCustomer(created);
        // Straight onto the new customer's khata, so the bill in progress is billed to them and the
        // cashier can carry on counting instead of searching for the name again.
        selectCustomer(created);
        // The reload only reconciles the row with the server's own numbers; the screen is already right,
        // so it must never hold the panel up or replace it with an error if it fails.
        try {
          const reloading = typeof refresh === 'function' ? refresh() : null;
          if (reloading && typeof reloading.then === 'function') reloading.catch(() => {});
        } catch (_) {}
      },
      onClose: () => setNewCustomerOpen(false)
    }),
    khataOpen && selectedCustomer && h(KhataModal, { customer: profile && profile.customer && profile.customer.id === selectedCustomer.id && Object.keys(profile.customer).length > 1 ? { ...selectedCustomer, ...profile.customer } : selectedCustomer, initialLedger: profile && profileFor.current === selectedCustomer.id ? profile : null, client, settings: data.settings, user: data.user, refresh, onClose: () => setKhataOpen(false) }),
  );
}

function ReceiptModal({ sale, customers, settings, onClose }) {
  const customer = customers.find(item => item.id === sale.customerId);
  const [shareNote, setShareNote] = useState('');
  const saleDate = new Date(sale.createdAt);
  const dateStr = saleDate.toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' });
  const timeStr = saleDate.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
  const storeName = (settings && settings.storeName) || 'Faislabadi General Store';
  const storePhone = (settings && settings.phone) || '';
  const storeAddress = (settings && settings.address) || '';
  const printerCfg = loadJson(printerConfigKey, { autoPrint: false, paperSize: '80' });
  const paperClass = 'paper-' + printerCfg.paperSize;
  const isCredit = sale.paymentType === 'Credit';
  const isPartial = isCredit && Number(sale.paidAmount) > 0 && Number(sale.paidAmount) < Number(sale.total);
  const methodLabel = isPartial ? t('partialPayment') : (isCredit ? t('udhaarPayment') : (sale.paymentType === 'Card' ? t('card') : t('cash')));
  const due = Math.max(0, Number(sale.total) - Number(sale.paidAmount));
  const handed = Math.max(Number(sale.paidAmount), Number(sale.receivedAmount) || 0);
  const change = !isCredit ? Math.max(0, handed - Number(sale.total)) : 0;
  const delivery = sale.delivery && typeof sale.delivery === 'object' ? sale.delivery : null;
  // Prefer the balance snapshotted at billing time: the in-memory customer list is still the
  // pre-sale copy for a moment after saving, so using it would print a stale total.
  const baseBalance = Number.isFinite(Number(sale.previousBalance))
    ? Number(sale.previousBalance)
    : (Number(customer && customer.balance) || 0);
  const accountPurchase = sale.paymentOnly ? 0 : (Number(sale.total) || 0);
  const accountPayment = Number(sale.paidAmount) || 0;
  const newBalanceValue = Number.isFinite(Number(sale.finalBalance))
    ? Number(sale.finalBalance)
    : Math.max(0, baseBalance + accountPurchase - accountPayment);
  const showAccount = sale.paymentOnly || due > 0 || baseBalance > 0 || (isCredit && sale.customerId && sale.customerId !== 'cus_walkin');
    useEffect(() => {
      function handlePrintKey(e) { if (e.key === 'F4') { e.preventDefault(); printReceiptNow(); } }
      window.addEventListener('keydown', handlePrintKey);
      return () => window.removeEventListener('keydown', handlePrintKey);
    }, []);
    // The bill goes as a picture of the printed receipt, not as text.
    const onWhatsapp = () => shareBillAsImage(sale, settings, customer, setShareNote);
  return ReactDOM.createPortal(h('div', { className: 'modal receipt-modal' + (sale.saving ? ' saving' : ''), onClick: onClose },
    h('section', { className: 'receipt ' + paperClass, onClick: function(e) { e.stopPropagation(); } },
      sale.preview && !sale.saving && h('div', { className: 'receipt-banner no-print' }, t('notSavedPreview')),
      // Shown on the instant receipt so the counter can see the bill is real and only the invoice number
      // is still on its way, instead of assuming the tap did nothing.
      sale.saving && h('div', { className: 'receipt-banner no-print saving-banner' }, LANG === 'ur' ? 'Ø¨Ù„ Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ø±ÛÛŒ ÛÛ’â€¦' : 'Saving the bill...'),
      h('div', { className: 'receipt-header' },
        h('div', { className: 'receipt-brand' }, h('img', { className: 'receipt-logo', src: 'logo.png?v=27', alt: '' })),
        h('h2', null, storeName),
        storeAddress && h('p', { className: 'receipt-info' }, storeAddress),
        storePhone && h('p', { className: 'receipt-info' }, storePhone)),
      h('div', { className: 'receipt-divider' }),
      h('div', { className: 'receipt-meta' },
        h('div', { className: 'receipt-row' }, h('span', null, t('invoiceWord')), h('span', null, sale.invoiceNo || t('pendingInvoice'))),
        h('div', { className: 'receipt-row' }, h('span', null, t('dateLabel')), h('span', null, dateStr)),
        h('div', { className: 'receipt-row' }, h('span', null, t('hPaymentTime')), h('span', null, timeStr)),
        h('div', { className: 'receipt-row' }, h('span', null, t('cashierLabel')), h('span', null, billCashierName(sale))),
        h('div', { className: 'receipt-row' }, h('span', null, t('customerLabel')), h('span', null, sale.customerNameAtBilling || sale.customerName || (customer && customer.name) || t('walkIn'))),
        h('div', { className: 'receipt-row' }, h('span', null, t('paymentLabel')), h('span', null, methodLabel)),
        sale.reference && h('div', { className: 'receipt-row' }, h('span', null, t('referenceLabel')), h('span', null, sale.reference)),
        sale.offlineDraft && h('div', { className: 'receipt-row receipt-status' }, h('span', null, 'Status'), h('span', null, 'OFFLINE - WILL SYNC'))),
      h('div', { className: 'receipt-divider' }),
      h('div', { className: 'receipt-items-header' },
        h('span', { className: 'ri-name' }, t('hProduct')),
        h('span', { className: 'ri-qty' }, t('qtyShort')),
        h('span', { className: 'ri-price' }, t('rateLabel')),
        h('span', { className: 'ri-total' }, t('totalWord'))),
      h('div', { className: 'receipt-items' },
        sale.items.map(function(item, itemIndex) {
          return h('div', { className: 'receipt-item', key: itemIndex + '-' + item.name },
            h('span', { className: 'ri-name' }, `${itemIndex + 1}. ${item.name}`),
            h('span', { className: 'ri-qty' }, `${item.qty} ${unitLabel(item.unit)}`),
            h('span', { className: 'ri-price' }, moneyRate(item.price)),
            h('span', { className: 'ri-total' }, moneyRate(item.price * item.qty)));
        })),
      h('div', { className: 'receipt-divider' }),
      h('div', { className: 'receipt-totals' },
        h('div', { className: 'receipt-row' }, h('span', null, t('subtotal')), h('span', null, money(sale.subtotal))),
        Number(sale.discount) > 0 && h('div', { className: 'receipt-row receipt-discount' }, h('span', null, t('discount')), h('span', null, '- ' + money(sale.discount))),
        Number(sale.additionalDiscount) > 0 && h('div', { className: 'receipt-row receipt-discount' }, h('span', null, t('additionalDiscount')), h('span', null, '- ' + money(sale.additionalDiscount))),
        Number(sale.tax) > 0 && h('div', { className: 'receipt-row' }, h('span', null, t('taxWord') + ' (' + (settings && settings.taxRate ? (settings.taxRate * 100).toFixed(0) : '18') + '%)'), h('span', null, money(sale.tax))),
        h('div', { className: 'receipt-row receipt-grand' }, h('span', null, t('grandTotalLabel')), h('span', null, money(sale.total))),
        handed > 0 && h('div', { className: 'receipt-row' }, h('span', null, t('amountReceived')), h('span', null, money(handed))),
        change > 0 && h('div', { className: 'receipt-row receipt-change' }, h('span', null, t('changeLabel')), h('span', null, money(change))),
        baseBalance > 0 ? h('div', { className: 'receipt-row' }, h('span', null, t('remainingUdhar')), h('span', null, money(baseBalance))) : h('div', { className: 'receipt-row' }, h('span', null, t('clearStatus')), h('span', null, t('clearBadge'))),
        h('div', { className: 'receipt-row receipt-change' }, h('span', null, t('paidLabel')), h('span', null, money(accountPayment))),
        (baseBalance > 0 || due > 0) && h('div', { className: 'receipt-row receipt-grand' }, h('span', null, t('newBalance')), h('span', null, money(newBalanceValue)))),
      delivery && h('div', { className: 'receipt-delivery' },
        h('div', { className: 'receipt-row receipt-delivery-head' }, h('span', null, t('deliveryInfo')), h('span', null, '')),
        DELIVERY_FIELDS.filter(([key]) => delivery[key]).map(function([key, labelKey]) {
          return h('div', { className: 'receipt-row', key: key }, h('span', null, t(labelKey)), h('span', null, delivery[key]));
        })),
      h('div', { className: 'receipt-divider' }),
      h('div', { className: 'receipt-paytype' },
        h('span', { className: 'receipt-badge ' + (isCredit ? 'badge-credit' : 'badge-cash') }, methodLabel)),
      h('div', { className: 'receipt-footer' },
        h('p', null, 'Thank you for shopping with us!'),
        h('p', { className: 'receipt-info' }, 'Goods once sold will not be exchanged or returned')),
      h('div', { className: 'receipt-credit' },
        h('p', { className: 'credit-title' }, 'Designed and Developed By'),
        h('p', { className: 'credit-name' }, 'Sohaib Ali'),
        h('p', { className: 'credit-phone' }, 'Mobile No: 03716055841')),
      h('div', { className: 'success-actions no-print' },
        customer && customer.phone
          ? h('button', { className: 'wa-btn', onClick: onWhatsapp }, t('whatsappBill'))
          : null,
        h('button', { className: 'secondary', onClick: function() { printReceiptNow(); } }, t('printBill')),
        h('button', { className: 'primary', onClick: onClose }, t('close'))),
      shareNote && h('div', { className: 'receipt-share-note no-print' }, shareNote))),
    document.body);
}

function DataPage({ page, data, client, refresh }) {
  const [message, setMessage] = useState('');
  const [form, setForm] = useState({});
  const [khata, setKhata] = useState(null);
  const [search, setSearch] = useState('');
  const [editCustomer, setEditCustomer] = useState(null);
  const [editProduct, setEditProduct] = useState(null);
  // Balances and stock shown here also come from the server, so reload when the list is opened rather
  // than relying on whatever was last pulled.
  useEffect(() => {
    if (refresh) refresh();
  }, [page]);
  const title = pages.find(item => item[0] === page)?.[1] || page;
  const allRows = page === 'customers' ? data.customers : data.products;
  // A stable serial number per customer, taken from the full list order so #3 stays #3 even while a
  // search narrows the table down. Matching the serial in the search box lets the counter look a
  // customer up by the number the khata page printed for them.
  const serialById = new Map((data.customers || []).map((row, index) => [row.id, index + 1]));
  const searchTerm = search.trim().toLowerCase();
  const rows = searchTerm
    ? allRows.filter(row => page === 'customers'
      ? `${serialById.get(row.id) || ''} ${row.name || ''} ${row.phone || ''} ${row.customerCode || ''}`.toLowerCase().includes(searchTerm)
      : `${row.name || ''} ${row.sku || ''} ${row.barcode || ''} ${row.category || ''}`.toLowerCase().includes(searchTerm))
    : allRows;
  function setProductField(field, value) {
    setForm(old => {
      const next = { ...old, [field]: value };
      if (['cost', 'profitType', 'profitValue'].includes(field)) {
        const cost = Number(next.cost || 0);
        const profitValue = Number(next.profitValue || 0);
        const price = next.profitType === 'percent' ? cost * (1 + profitValue / 100) : cost + profitValue;
        next.price = String(Math.max(0, Math.round(price)));
      }
      return next;
    });
  }
  async function addRecord(event) {
    event.preventDefault();
    setMessage('');
    try {
      if (page === 'products' || page === 'inventory') await client.post('/api/products', form);
      if (page === 'customers') await client.post('/api/customers', form);
      setForm({});
      refresh();
      setMessage(t('saved'));
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  if (page === 'reports') return h(Reports, { data, client, refresh });
  if (page === 'purchases') return h(Purchases, { data, client, refresh });
  if (page === 'users') return h(UsersAdmin, { client });
  if (page === 'returns') return h(ReturnsPage, { data, client, refresh });
  if (page === 'settings') return h(Settings, { data, client });

  function customerRow(row) {
    const canDeleteCustomers = data.user.role === 'Admin' || data.user.role === 'Manager';
    // Same rule as the khata itself: once nothing is owed the lifetime figures read as zero here too,
    // so a cleared account no longer looks like it is still carrying old credit in the customer list.
    const settled = !(Number(row.balance) > 0);
    return h('tr', { key: row.id },
      h('td', { className: 'row-serial' }, serialById.get(row.id) || ''),
      h('td', null, h('strong', null, row.name), h('div', { className: 'row-id' }, `#${row.id}`)),
      h('td', null, row.phone || ''),
      h('td', null, row.cnicMasked || ''),
      h('td', null, row.customerCode || ''),
      h('td', null, money(settled ? 0 : row.creditPurchases)),
      h('td', null, money(settled ? 0 : row.totalPaid)),
      h('td', null, h('strong', { style: Number(row.balance) > 0 ? { color: '#c0392b' } : null }, money(row.balance))),
      h('td', null, row.lastPaymentAt ? toDateInputValue(row.lastPaymentAt) : h('span', { className: 'muted' }, '-')),
      h('td', null, row.lastPaymentAt ? toTimeInputValue(row.lastPaymentAt) : h('span', { className: 'muted' }, '-')),
      h('td', null, Number(row.balance) > 0 ? h(Badge, { tone: 'warning' }, t('udharBadge')) : h(Badge, { tone: 'success' }, t('clearBadge'))),
      h('td', { className: 'action-cell' },
        h('div', { className: 'action-group' },
          // Paying and clearing live inside the khata, so the list keeps only the three actions the
          // counter asked for: open the khata, edit the customer, delete the customer.
          h('button', { className: 'secondary khata-btn', onClick: () => setKhata(row) }, t('khata')),
          h('button', { className: 'secondary khata-btn', onClick: () => setEditCustomer(row) }, t('editLabel')),
          canDeleteCustomers && h('button', { className: 'secondary khata-btn danger-btn', onClick: () => confirmDeleteCustomer(row) }, t('delete')))));
  }
  async function confirmDeleteCustomer(row) {
    const ok = await askConfirm(LANG === 'ur'
      ? `"${row.name}" Ú©Ùˆ ÚˆÛŒÙ„ÛŒÙ¹ Ú©Ø±ÛŒÚºØŸ`
      : `Delete customer "${row.name}"?`,
      LANG === 'ur'
      ? `ÛŒÛ Ú¯Ø§ÛÚ© Ø­Ø°Ù ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û” Ø§Ú¯Ø± Ø§Ø³ Ú©ÛŒ Ø¨ÙÙ„Ù†Ú¯ ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± ØªØ§Ø±ÛŒØ® ÛÛ’ ØªÙˆ Ø­Ø°Ù Ù†ÛÛŒÚº ÛÙˆ Ú¯Ø§Û”`
      : `This customer will be deleted. If the customer has billing or udhaar history, deletion is blocked to keep old bills correct.`);
    if (!ok) return;
    try {
      await client.del(`/api/customers/${row.id}`);
      setMessage(LANG === 'ur' ? `"${row.name}" ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”` : `"${row.name}" deleted.`);
      refresh();
    } catch (err) {
      const msg = String((err && err.error) || (err && err.message) || '');
      if (/CUSTOMER_IN_USE/i.test(msg) || /billing or udhaar history/i.test(msg)) {
        setMessage(LANG === 'ur'
          ? `"${row.name}" Ú©ÛŒ Ø¨ÙÙ„Ù†Ú¯/Ø§ÙØ¯Ú¾Ø§Ø± ØªØ§Ø±ÛŒØ® ÛÛ’ØŒ Ø§Ø³ Ù„ÛŒÛ’ ÚˆÛŒÙ„ÛŒÙ¹ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û” Ù¾Ø±Ø§Ù†Û’ Ø¨Ù„ Ù…Ø­ÙÙˆØ¸ Ø±Ú©Ú¾Ù†Û’ Ú©Û’ Ù„ÛŒÛ’ Ø±Ú©Ú¾Ø§ Ø¬Ø§ØªØ§ ÛÛ’Û”`
          : `"${row.name}" has billing/udhaar history and cannot be deleted. It is kept so old bills stay correct.`);
      } else {
        setMessage(friendlyError(err));
      }
    }
  }
  async function confirmClearUdhar(row) {
    const ok = await askConfirm(LANG === 'ur'
      ? `${row.name} Ú©Ø§ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù„ÛŒØ± Ú©Ø±ÛŒÚºØŸ`
      : `Clear udhar for ${row.name}?`,
      LANG === 'ur'
      ? `Ø¨Ù‚ÛŒÛ: ${money(row.balance)}\n\nÛŒÛ Ø§ÙØ¯Ú¾Ø§Ø± Ù…Ú©Ù…Ù„ Ø§Ø¯Ø§ Ø´Ø¯Û Ù‚Ø±Ø§Ø± Ù¾Ø§Ø¦Û’ Ú¯Ø§ Ø§ÙˆØ± Ø¨ÛŒÙ„Ù†Ø³ Ø±ÙˆÙ¾Û’ 0 ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û” Ù…Ú©Ù…Ù„ ØªØ§Ø±ÛŒØ® Ù…Ø­ÙÙˆØ¸ Ø±ÛÛ’ Ú¯ÛŒÛ”`
      : `Remaining balance: ${money(row.balance)}\n\nThis marks the udhar as FULLY PAID and sets the balance to Rs 0. Full payment history will be kept permanently.`);
    if (!ok) return;
    try {
      await client.post(`/api/customers/${row.id}/clear-udhar`, {});
      setMessage(LANG === 'ur' ? `${row.name} Ú©Ø§ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù„ÛŒØ± ÛÙˆ Ú¯ÛŒØ§Û” ØªØ§Ø±ÛŒØ® Ù…Ø­ÙÙˆØ¸ ÛÛ’Û”` : `${row.name}'s udhar cleared. History preserved.`);
      refresh();
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  function productRow(row) {
    const canDeleteProducts = data.user.role === 'Admin' || data.user.role === 'Manager';
    const isLow = Number(row.stock) <= Number(row.reorderLevel || 0);
    return h('tr', { key: row.id },
      h('td', null, h('strong', null, row.name), row.barcode ? h('small', { style: { display: 'block', color: '#64748b' } }, `${t('barcodeLabel')} ${row.barcode}`) : null),
      h('td', null, row.sku || ''),
      h('td', null, row.category || ''),
      h('td', null, `${row.stock} ${unitLabel(row.unit)}`, isLow && row.active !== false ? h('span', null, ' ', h(Badge, { tone: 'danger' }, t('lowBadge'))) : null),
      h('td', null, money(row.cost)),
      h('td', null, h(Badge, { tone: row.price - row.cost > 0 ? 'success' : 'danger' }, money(row.price - row.cost))),
      h('td', null, `${money(row.price)}/${rateBasisLabel({ unit: row.unit }, row)}`),
      h('td', null, row.active === false || row.status === 'inactive' ? h(Badge, { tone: 'neutral' }, t('inactiveBadge')) : h(Badge, { tone: 'success' }, t('activeBadge'))),
      h('td', null,
        canDeleteProducts && h('button', { className: 'secondary small', onClick: () => setEditProduct(row) }, t('editLabel')),
        canDeleteProducts && (page === 'products' || page === 'inventory') && h('button', { className: 'secondary danger-btn small', onClick: () => confirmDeleteProduct(row) }, t('delete'))));
  }
  async function confirmDeleteProduct(row) {
    const ok = await askConfirm(LANG === 'ur'
      ? `"${row.name}" ÚˆÛŒÙ„ÛŒÙ¹ Ú©Ø±ÛŒÚºØŸ`
      : `Delete "${row.name}"?`,
      LANG === 'ur'
      ? `Ø§Ú¯Ø± ÛŒÛ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ø³ÛŒ Ø¨Ù„ Ù…ÛŒÚº Ø¢ Ú†Ú©ÛŒ ÛÛ’ ØªÙˆ ÚˆÛŒÙ„ÛŒÙ¹ Ú©Û’ Ø¨Ø¬Ø§Ø¦Û’ "Ø¨Ù†Ø¯ (Inactive)" Ú©ÛŒØ§ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”`
      : `If this product has billing history it will be marked Inactive instead of being deleted.`);
    if (!ok) return;
    try {
      await client.del(`/api/products/${row.id}`);
      setMessage(LANG === 'ur' ? `"${row.name}" Ø§Ù†ÙˆÛŒÙ†Ù¹Ø±ÛŒ Ø³Û’ ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆ Ú¯Ø¦ÛŒÛ”` : `"${row.name}" deleted from inventory.`);
      refresh();
    } catch (err) {
      const msg = String((err && err.message) || '');
      if (/PRODUCT_IN_USE/i.test(msg) || /billing history/i.test(msg)) {
        const markInactive = await askConfirm(LANG === 'ur'
          ? `"${row.name}" Ø¨Ù†Ø¯ (Inactive) Ú©Ø±ÛŒÚºØŸ`
          : `Mark "${row.name}" as Inactive?`,
          LANG === 'ur'
          ? `ÛŒÛ Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ù¾ÙˆØ³ Ø³Û’ Ú†Ú¾Ù¾ Ø¬Ø§Ø¦Û’ Ú¯Ø§ Ù„ÛŒÚ©Ù† Ù¾Ø±Ø§Ù†Û’ Ø¨Ù„ Ù…Ø­ÙÙˆØ¸ Ø±ÛÛŒÚº Ú¯Û’Û”`
          : `It will hide from POS but old bills stay correct.`);
        if (markInactive) {
          try {
            await client.put(`/api/products/${row.id}`, { active: false, status: 'inactive' });
            setMessage(LANG === 'ur' ? `"${row.name}" Ø¨Ù†Ø¯ (Inactive) Ú©Ø± Ø¯ÛŒØ§ Ú¯ÛŒØ§Û”` : `"${row.name}" marked as Inactive.`);
            await refresh();
          } catch (innerErr) {
            setMessage(friendlyError(innerErr));
          }
        }
      } else {
        setMessage(friendlyError(err));
      }
    }
  }
  const headers = page === 'customers'
    ? ['#', t('hName'), t('hPhone'), t('hCnic'), t('phCustomerCode'), t('hTotalCredit'), t('hTotalPaid'), t('hBalance'), t('hPaymentDate'), t('hPaymentTime'), t('thStatus'), t('hActions')]
    : [t('hProduct'), t('hSku'), t('hCategory'), t('hStock'), t('hCost'), t('hProfit'), t('hPrice'), t('thStatus'), t('hActions')];
  const thead = h('thead', null, h('tr', null, headers.map((label, index) => h('th', { key: index }, label))));
  const tbody = h('tbody', null, rows.length ? rows.map(row => (page === 'customers' ? customerRow(row) : productRow(row)))
    : h('tr', null, h('td', { colSpan: headers.length }, LANG === 'ur' ? 'Ú©Ú†Ú¾ Ù†ÛÛŒÚº Ù…Ù„Ø§' : 'No matching records found.')));
  const customersExport = page === 'customers'
    ? h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/customers/export.csv', 'customers.csv') }, 'Export CSV')
    : h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/reports/export.csv', 'sales-report.csv') }, 'Export CSV');

  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('management')), h('h1', null, title)), customersExport),
    message && h('div', { className: 'notice' }, message),
    ['products', 'inventory', 'customers'].includes(page) && h('form', { className: 'inline-form', onSubmit: addRecord },
      page === 'customers' ? [
        h('input', { key: 'name', placeholder: t('phName'), value: form.name || '', onChange: e => setForm({ ...form, name: e.target.value }), required: true }),
        h('input', { key: 'phone', placeholder: t('phPhone'), value: form.phone || '', onChange: e => setForm({ ...form, phone: e.target.value }) }),
        h('input', { key: 'cnic', placeholder: t('phCnicOptional'), value: form.cnic || '', onChange: e => setForm({ ...form, cnic: e.target.value }) }),
        h('input', { key: 'address', placeholder: t('phAddressOptional'), value: form.address || '', onChange: e => setForm({ ...form, address: e.target.value }) }),
        h('input', { key: 'customerCode', placeholder: t('phCustomerCode'), value: form.customerCode || '', onChange: e => setForm({ ...form, customerCode: e.target.value }) }),
        h('button', { key: 'save', className: 'primary' }, t('addCustomer'))
      ] : [
        h('input', { key: 'name', placeholder: t('phProductName'), value: form.name || '', onChange: e => setProductField('name', e.target.value), required: true }),
        h('input', { key: 'category', placeholder: t('phCategory'), value: form.category || '', onChange: e => setProductField('category', e.target.value) }),
        h('input', { key: 'sku', placeholder: 'SKU / code', value: form.sku || '', onChange: e => setProductField('sku', e.target.value) }),
        h('input', { key: 'barcode', placeholder: 'Barcode (optional)', value: form.barcode || '', onChange: e => setProductField('barcode', e.target.value) }),
        h('input', { key: 'cost', type: 'number', min: '0', placeholder: t('phCost'), value: form.cost || '', onChange: e => setProductField('cost', e.target.value), required: true }),
        h('select', { key: 'profitType', value: form.profitType || 'amount', onChange: e => setProductField('profitType', e.target.value) }, [h('option', { key: 'amount', value: 'amount' }, t('profitRs')), h('option', { key: 'percent', value: 'percent' }, t('profitPercent'))]),
        h('input', { key: 'profitValue', type: 'number', min: '0', placeholder: t('phOwnerProfit'), value: form.profitValue || '', onChange: e => setProductField('profitValue', e.target.value) }),
        h('input', { key: 'price', type: 'number', min: '0', placeholder: t('phSalePriceAuto'), title: t('phSalePriceAuto'), value: form.price || '', onChange: e => setProductField('price', e.target.value), required: true }),
        h('select', { key: 'unit', value: form.unit || 'pcs', onChange: e => setProductField('unit', e.target.value), title: t('looseItem') }, UNITS.map(unit => h('option', { key: unit.value, value: unit.value }, unit.urdu))),
        h('input', { key: 'stock', type: 'number', step: 'any', placeholder: t('hStock'), value: form.stock || '', onChange: e => setProductField('stock', e.target.value) }),
        h('input', { key: 'reorderLevel', type: 'number', min: '0', placeholder: t('phLowAlertAt'), value: form.reorderLevel || '', onChange: e => setProductField('reorderLevel', e.target.value) }),
        h('div', { key: 'uom', style: { flexBasis: '100%' } },
          h('div', { className: 'section-label' }, t('uomTitle')),
          h(UomEditor, { value: form.uom, baseUnit: form.unit || 'pcs', onChange: uom => setProductField('uom', uom) })),
        h('button', { key: 'save', className: 'primary' }, t('addProduct'))
      ]),
    ['products', 'inventory', 'customers'].includes(page) && h('div', { className: 'table-toolbar' },
      h('label', { className: 'search' }, h('input', { type: 'search', value: search, onChange: e => setSearch(e.target.value), placeholder: page === 'customers'
        ? (LANG === 'ur' ? 'Ú¯Ø§ÛÚ© Ú©Ø§ Ù†Ù…Ø¨Ø±ØŒ Ù†Ø§Ù… ÛŒØ§ ÙÙˆÙ† ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...' : 'Search customers by number, name or phone...')
        : (LANG === 'ur' ? 'Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©Ø§ Ù†Ø§Ù… ØªÙ„Ø§Ø´ Ú©Ø±ÛŒÚº...' : 'Search products by name...') })),
      rows.length < allRows.length && h('small', { className: 'muted' }, `${rows.length} / ${allRows.length}`)),
    h('article', { className: 'panel data-panel' }, h('div', { className: 'table-wrap' }, h('table', null, thead, tbody))),
    khata && h(KhataModal, { customer: khata, client, settings: data.settings, user: data.user, onClose: () => setKhata(null), refresh }),
    editCustomer && h(CustomerEditModal, { customer: editCustomer, client, refresh, products: data.products || [], canEditUdhar: data.user.role === 'Admin' || data.user.role === 'Manager', onClose: () => setEditCustomer(null) }),
    editProduct && h(ProductEditModal, { product: editProduct, client, refresh, onClose: () => setEditProduct(null) }));
}

function WarehousePage({ data, client, refresh }) {
  const [message, setMessage] = useState('');
  const [form, setForm] = useState({});
  const [search, setSearch] = useState('');
  const [transferModal, setTransferModal] = useState(null);
  const [linkModal, setLinkModal] = useState(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [editWh, setEditWh] = useState(null);
  const items = (data.warehouses || []).filter(item => {
    if (!search) return true;
    const q = search.toLowerCase();
    return `${item.name} ${item.sku || ''} ${item.barcode || ''} ${item.category || ''} ${item.location || ''} ${item.supplier || ''}`.toLowerCase().includes(q);
  });
  const products = data.products || [];
  const productsByName = {};
  products.forEach(p => { productsByName[p.id] = p; });

  async function addItem(event) {
    event.preventDefault();
    setMessage('');
    try {
      await client.post('/api/warehouses', form);
      setForm({});
      await refresh();
      setMessage(t('saved'));
    } catch (err) { setMessage(friendlyError(err)); }
  }

  async function deleteItem(row) {
    const ok = await askConfirm(LANG === 'ur' ? `"${row.name}" Ú¯ÙˆØ¯Ø§Ù… Ø³Û’ ÛÙ¹Ø§Ø¦ÛŒÚºØŸ` : `Delete "${row.name}" from warehouse?`,
      LANG === 'ur' ? `ÛŒÛ Ø¹Ù…Ù„ ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û”` : `This cannot be undone.`);
    if (!ok) return;
    try {
      await client.del(`/api/warehouses/${row.id}`);
      setMessage(LANG === 'ur' ? `"${row.name}" Ú¯ÙˆØ¯Ø§Ù… Ø³Û’ ÛÙ¹Ø§ÛŒØ§ Ú¯ÛŒØ§Û”` : `"${row.name}" removed from warehouse.`);
      await refresh();
    } catch (err) { setMessage(friendlyError(err)); }
  }

  function packOptions(item) {
    const opts = [];
    if (Number(item.kgPerBoree) > 0) opts.push({ value: 'boree', factor: Number(item.kgPerBoree), label: `${t('whBores')} (1 = ${item.kgPerBoree} kg)` });
    if (Number(item.pcsPerCarton) > 0) opts.push({ value: 'carton', factor: Number(item.pcsPerCarton), label: `Carton (1 = ${item.pcsPerCarton} pcs)` });
    return opts;
  }

  function packPreview() {
    if (!transferModal) return '';
    const opt = packOptions(transferModal.item).find(o => o.value === (transferModal.convert || 'none'));
    if (!opt) return t('packSpec') + ': ' + t('whNoLink');
    const qty = Number(transferModal.qty) || 0;
    const converted = Math.round(qty * opt.factor * 1000) / 1000;
    return `${qty} ${opt.value === 'boree' ? t('whBores') : 'carton'} x ${opt.factor} = ${converted}`;
  }

  async function doTransfer(direction) {
    if (!transferModal) return;
    const qty = Number(transferModal.qty);
    if (!qty || qty <= 0) { setMessage(LANG === 'ur' ? 'Ø¯Ø±Ø³Øª ØªØ¹Ø¯Ø§Ø¯ Ù„Ú©Ú¾ÛŒÚºÛ”' : 'Enter a valid quantity.'); return; }
    setMessage('');
    // Packs are counted on the warehouse side, so conversion only applies to toProduct.
    const convert = direction === 'toProduct' ? (transferModal.convert || 'none') : 'none';
    try {
      await client.post('/api/warehouses/transfer', { warehouseId: transferModal.item.id, productId: transferModal.productId, qty, direction, convert });
      setTransferModal(null);
      await refresh();
      setMessage(t('transferDone'));
    } catch (err) { setMessage(friendlyError(err)); }
  }

  function linkProduct(whItem) {
    setLinkQuery('');
    setLinkModal(whItem);
  }

  async function doLinkProduct(product) {
    const whItem = linkModal;
    if (!whItem || !product) return;
    setLinkModal(null);
    try {
      await client.put(`/api/warehouses/${whItem.id}`, { linkedProductId: product.id });
      await refresh();
      setMessage(LANG === 'ur' ? `Ù„Ù†Ú© ÛÙˆ Ú¯ÛŒØ§: ${product.name}` : `Linked: ${product.name}`);
    } catch (err) { setMessage(friendlyError(err)); }
  }

  async function unlinkProduct(whItem) {
    try {
      await client.put(`/api/warehouses/${whItem.id}`, { linkedProductId: '' });
      await refresh();
    } catch (err) { setMessage(friendlyError(err)); }
  }

  function renderTable() {
    var headers = h('thead', null, h('tr', null,
      [t('hProduct'), t('hSku'), t('hCategory'), t('hStock'), t('whLocation'), t('whSupplier'), t('linkedProduct'), t('thStatus'), t('hActions')]
        .map(function(label, i) { return h('th', { key: i }, label); })));
    var bodyRows = items.map(function(item) {
      var isLow = Number(item.stock) <= Number(item.reorderLevel || 0);
      var linked = item.linkedProductId && productsByName[item.linkedProductId];
      return h('tr', { key: item.id },
        h('td', null, h('strong', null, item.name), item.barcode ? h('small', { style: { display: 'block', color: '#64748b' } }, t('barcodeLabel') + ' ' + item.barcode) : null),
        h('td', null, item.sku || ''),
        h('td', null, item.category || ''),
        h('td', null, item.stock + ' ' + unitLabel(item.unit), isLow ? h('span', null, ' ', h(Badge, { tone: 'danger' }, t('lowBadge'))) : null,
          stockPackLabel(item).length ? h('small', { style: { display: 'block', color: '#315f95' } }, stockPackLabel(item).join(' Â· ')) : null),
        h('td', null, item.location || ''),
        h('td', null, item.supplier || ''),
        h('td', null, linked
          ? h('span', null, h(Badge, { tone: 'success' }, linked.name), ' ', h('button', { className: 'secondary danger-btn small', style: { marginLeft: '4px', padding: '2px 6px', fontSize: '11px' }, onClick: function() { unlinkProduct(item); } }, t('unlinkProduct')))
          : h('button', { className: 'secondary small', onClick: function() { linkProduct(item); } }, t('linkProduct'))),
        h('td', null, item.active === false || item.status === 'inactive' ? h(Badge, { tone: 'neutral' }, t('inactiveBadge')) : h(Badge, { tone: 'success' }, t('activeBadge'))),
        h('td', null,
          h('button', { className: 'secondary small', onClick: function() { setEditWh(item); } }, t('editLabel')),
          h('button', { className: 'secondary small', onClick: function() { setTransferModal({ item: item, productId: item.linkedProductId || '', qty: '' }); } }, t('whTransfer')),
          h('button', { className: 'secondary danger-btn small', onClick: function() { deleteItem(item); } }, t('delete'))));
    });
    return h('article', { className: 'panel data-panel' },
      h('div', { className: 'table-wrap' },
        h('table', null, headers, h('tbody', null, bodyRows))));
  }

  function renderTransferModal() {
    if (!transferModal) return null;
    return h('div', { style: { position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }, onClick: function(e) { if (e.target.style.background) setTransferModal(null); } },
      h('div', { style: { background: '#fff', borderRadius: '14px', padding: '24px', maxWidth: '400px', width: '90%', boxShadow: '0 8px 32px rgba(0,0,0,0.25)' }, onClick: function(e) { e.stopPropagation(); } },
        h('h3', { style: { margin: '0 0 16px' } }, t('whTransfer') + ': ' + transferModal.item.name),
        h('div', { style: { marginBottom: '12px' } },
          h('label', { style: { display: 'block', marginBottom: '4px', fontWeight: 600 } }, t('hProduct')),
          h('select', { style: { width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #ddd' }, value: transferModal.productId, onChange: function(e) { setTransferModal(Object.assign({}, transferModal, { productId: e.target.value })); } },
            h('option', { value: '' }, '-- Select Product --'),
            products.filter(function(p) { return p.active !== false; }).map(function(p) {
              return h('option', { key: p.id, value: p.id }, p.name + ' (' + (p.stock || 0) + ' in stock)');
            }))),
        h('div', { style: { marginBottom: '12px' } },
          h('label', { style: { display: 'block', marginBottom: '4px', fontWeight: 600 } }, t('phTransferQty')),
          h('input', { type: 'number', min: '1', step: 'any', style: { width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #ddd' }, value: transferModal.qty, onChange: function(e) { setTransferModal(Object.assign({}, transferModal, { qty: e.target.value })); }, placeholder: (LANG === 'ur' ? 'Ú¯ÙˆØ¯Ø§Ù… Ù…ÛŒÚº Ù…ÙˆØ¬ÙˆØ¯' : 'In warehouse') + ': ' + transferModal.item.stock }),
          h('select', { style: { width: '100%', marginTop: '8px', padding: '8px', borderRadius: '8px', border: '1px solid #ddd' }, value: transferModal.convert || 'none', onChange: function(e) { setTransferModal(Object.assign({}, transferModal, { convert: e.target.value })); } },
            h('option', { value: 'none' }, unitLabel(transferModal.item.unit)),
            packOptions(transferModal.item).map(function(opt) { return h('option', { key: opt.value, value: opt.value }, opt.label); })),
          h('small', { style: { display: 'block', marginTop: '6px', color: '#66736f' } }, packPreview())),
        h('div', { style: { display: 'flex', gap: '10px' } },
          h('button', { className: 'primary', disabled: !transferModal.productId, onClick: function() { doTransfer('toProduct'); } }, t('whTransferToProduct')),
          h('button', { className: 'primary', disabled: !transferModal.productId, onClick: function() { doTransfer('toWarehouse'); } }, t('whTransferToWarehouse')),
          h('button', { className: 'secondary', onClick: function() { setTransferModal(null); } }, t('close')))));
  }

  function renderLinkModal() {
    if (!linkModal) return null;
    const q = linkQuery.trim().toLowerCase();
    const matches = products
      .filter(function(p) { return p.active !== false; })
      .filter(function(p) {
        if (!q) return true;
        return `${p.name || ''} ${p.sku || ''} ${p.barcode || ''} ${p.category || ''}`.toLowerCase().includes(q);
      })
      .slice(0, 60);
    return h('div', {
      style: { position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' },
      onClick: function(e) { if (e.target.style.background) setLinkModal(null); }
    },
      h('div', { style: { background: '#fff', borderRadius: '14px', padding: '24px', maxWidth: '460px', width: '92%', maxHeight: '86vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,0.25)' }, onClick: function(e) { e.stopPropagation(); } },
        h('h3', { style: { margin: '0 0 4px' } }, t('linkProduct')),
        h('small', { style: { display: 'block', marginBottom: '12px', color: '#66736f' } }, linkModal.name),
        h('input', {
          autoFocus: true, value: linkQuery, placeholder: t('searchProductsToLink'),
          onChange: function(e) { setLinkQuery(e.target.value); },
          style: { width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ddd', marginBottom: '12px' }
        }),
        h('div', { style: { overflowY: 'auto', flex: '1 1 auto', minHeight: '120px' } },
          matches.length === 0
            ? h('p', { className: 'empty-copy' }, t('noProductFound'))
            : h('div', null, matches.map(function(p) {
                return h('button', {
                  key: p.id, className: 'search-item', style: { width: '100%', textAlign: 'left' },
                  onClick: function() { doLinkProduct(p); }
                },
                  h('span', { className: 'search-item-name' }, p.name),
                  h('span', { className: 'search-item-meta' }, p.sku || p.category || ''),
                  h('span', { className: 'search-item-price' }, money(p.price || 0)));
              }))),
        h('div', { style: { display: 'flex', gap: '10px', marginTop: '16px' } },
          h('button', { className: 'secondary', onClick: function() { setLinkModal(null); } }, t('close')))));
  }

  return h('div', { className: 'page' },
    h('div', { className: 'page-title' },
      h('div', null, h('p', { className: 'eyebrow' }, t('whEyebrow')), h('h1', null, t('nav_warehouse')))),
    message && h('div', { className: 'notice' }, message),
    h('form', { className: 'inline-form', onSubmit: addItem },
      h('input', { key: 'name', placeholder: t('phWhName'), value: form.name || '', onChange: e => setForm({ ...form, name: e.target.value }), required: true }),
      h('input', { key: 'sku', placeholder: 'SKU / code', value: form.sku || '', onChange: e => setForm({ ...form, sku: e.target.value }) }),
      h('input', { key: 'barcode', placeholder: 'Barcode', value: form.barcode || '', onChange: e => setForm({ ...form, barcode: e.target.value }) }),
      h('input', { key: 'category', placeholder: t('phCategory'), value: form.category || '', onChange: e => setForm({ ...form, category: e.target.value }) }),
      h('input', { key: 'stock', type: 'number', step: 'any', placeholder: t('hStock'), value: form.stock || '', onChange: e => setForm({ ...form, stock: e.target.value }) }),
      h('input', { key: 'reorderLevel', type: 'number', min: '0', placeholder: t('phLowAlertAt'), value: form.reorderLevel || '', onChange: e => setForm({ ...form, reorderLevel: e.target.value }) }),
      h('select', { key: 'unit', value: form.unit || 'pcs', onChange: e => setForm({ ...form, unit: e.target.value }) },
        UNITS.map(unit => h('option', { key: unit.value, value: unit.value }, unit.urdu))),
      h('input', { key: 'location', placeholder: t('phWhLocation'), value: form.location || '', onChange: e => setForm({ ...form, location: e.target.value }) }),
      h('input', { key: 'supplier', placeholder: t('phWhSupplier'), value: form.supplier || '', onChange: e => setForm({ ...form, supplier: e.target.value }) }),
      h('input', { key: 'kgPerBoree', type: 'number', min: '0', step: 'any', placeholder: t('kgPerBoreePh'), value: form.kgPerBoree || '', onChange: e => setForm({ ...form, kgPerBoree: e.target.value }) }),
      h('input', { key: 'pcsPerCarton', type: 'number', min: '0', step: 'any', placeholder: t('pcsPerCartonPh'), value: form.pcsPerCarton || '', onChange: e => setForm({ ...form, pcsPerCarton: e.target.value }) }),
      h('button', { key: 'save', className: 'primary' }, t('whAddItem'))),
    h('div', { style: { margin: '12px 0' } },
      h('input', { type: 'search', placeholder: t('searchPlaceholder'), value: search, onChange: e => setSearch(e.target.value), style: { width: '100%', maxWidth: '400px', padding: '8px 12px', border: '1px solid #ddd', borderRadius: '8px' } })),
    renderTable(),
    renderTransferModal(),
    renderLinkModal(),
    editWh && h(WarehouseEditModal, { item: editWh, client, refresh, onClose: () => setEditWh(null) }));
}

function KhataModal({ customer, client, settings, user, onClose, refresh, initialLedger }) {
  // Paint the last ledger for this customer immediately, then refresh it in the background. Opening the
  // same khata a second time no longer waits on the network just to show rows that have not changed.
  const cachedLedger = khataLedgerCache[customer.id];
  const seed = cachedLedger || (initialLedger && initialLedger.customer && initialLedger.customer.id === customer.id ? {
    entries: initialLedger.entries || [],
    history: initialLedger.history || [],
    balanceAfter: initialLedger.historyBalanceAfter || initialLedger.balanceAfter || {},
    clearedAt: initialLedger.clearedAt || (initialLedger.customer && initialLedger.customer.khataClearedAt) || null,
    balance: Number((initialLedger.customer && initialLedger.customer.balance) != null ? initialLedger.customer.balance : customer.balance)
  } : null);
  const [entries, setEntries] = useState(seed ? seed.entries : null);
  const [history, setHistory] = useState(seed ? seed.history : []);
  const [balanceAfter, setBalanceAfter] = useState(seed ? seed.balanceAfter : {});
  const [clearedAt, setClearedAt] = useState(seed ? seed.clearedAt : null);
  const [monthFilter, setMonthFilter] = useState('all');
  const [printMonth, setPrintMonth] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [summary, setSummary] = useState({ creditPurchases: customer.creditPurchases || 0, totalPaid: customer.totalPaid || 0 });
  const [balance, setBalance] = useState(seed ? seed.balance : customer.balance);
  const [amount, setAmount] = useState('');
  const [payDate, setPayDate] = useState(toDateInputValue(new Date().toISOString()));
  const [payTime, setPayTime] = useState(toTimeInputValue(new Date().toISOString()));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [udharOpen, setUdharOpen] = useState(false);
  const [udharForm, setUdharForm] = useState({ amount: '', note: '', reference: '' });
  const [udharDate, setUdharDate] = useState(toDateInputValue(new Date().toISOString()));
  const [udharTime, setUdharTime] = useState(toTimeInputValue(new Date().toISOString()));
  // The server only lets Admin/Manager record or clear udhar, so do not show controls that will 403.
  const canManageUdhar = !user || user.role === 'Admin' || user.role === 'Manager';
  async function loadLedger(currentOnly = true) {
    try {
      const payload = await client.get(`/api/customers/${customer.id}/ledger${currentOnly ? '?current=1' : ''}`);
      // The server sends the current book as `entries` and the whole history as `history`. The khata
      // popup keeps the full history on hand so an old month can still be opened, then hides anything
      // at or before the last clearing in the default view.
      const nextEntries = payload.entries || [];
      const nextBalanceAfter = payload.historyBalanceAfter || payload.balanceAfter || {};
      const nextClearedAt = payload.clearedAt || (payload.customer && payload.customer.khataClearedAt) || null;
      const nextBalance = payload.customer.balance;
      const nextHistory = payload.history || (khataLedgerCache[customer.id] && khataLedgerCache[customer.id].history) || [];
      setEntries(payload.entries || []);
      setHistory(nextHistory);
      setBalanceAfter(nextBalanceAfter);
      setClearedAt(payload.clearedAt || (payload.customer && payload.customer.khataClearedAt) || null);
      setBalance(payload.customer.balance);
      // Recompute the lifetime totals from the current book's ledger entries so they always match
      // the customer table (which decorates from the same source of truth). Entries at or before the
      // last clearing belong to a closed book and are excluded.
      const clearedAtMs = nextClearedAt ? new Date(nextClearedAt).getTime() : null;
      const inCurrentBook = (entry) => {
        if (!clearedAtMs) return true;
        return new Date(entry.at || entry.createdAt || 0).getTime() > clearedAtMs;
      };
      const currentBookEntries = (payload.entries || []).filter(inCurrentBook);
      const computedCredit = currentBookEntries.reduce((sum, entry) => {
        if (entry.type === 'sale') return sum + Number(entry.udharAdded || 0);
        if (entry.type === 'udhar') return sum + Number(entry.amount || 0);
        return sum;
      }, 0);
      const computedPaid = currentBookEntries.reduce((sum, entry) => {
        if (entry.type === 'payment') return sum + Number(entry.amount || 0);
        return sum;
      }, 0);
      setSummary({ creditPurchases: round3(computedCredit), totalPaid: round3(computedPaid) });
      khataLedgerCache[customer.id] = { entries: nextEntries, history: nextHistory, balanceAfter: nextBalanceAfter, clearedAt: nextClearedAt, balance: nextBalance };
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  // Load the full history (not just the current book) when the cashier picks an old month to print or
  // view. Called on demand so the khata popup still opens fast.
  async function loadFullHistory() {
    if (khataLedgerCache[customer.id]?.history?.length) {
      setHistory(khataLedgerCache[customer.id].history);
      return khataLedgerCache[customer.id].history;
    }
    await loadLedger(false);
    return khataLedgerCache[customer.id]?.history || [];
  }
  // Print a single month's khata: month name at the top, that month's credit sales and payments, the
  // carried-over balance from before the month, and the closing balance at month-end. Previous month's
  // dues are shown so the customer sees exactly what was outstanding going into this month.
  async function printMonthStatement(monthKey) {
    try {
      setBusy(true);
      // Need full history to compute carried-in balance from before the month.
      await loadFullHistory();
      const ledger = khataLedgerCache[customer.id] || {};
      const currentMonthKey = toDateInputValue(new Date()).slice(0, 7);
      const anchor = monthKey === currentMonthKey ? balance : null;
      const totals = monthStatementTotals(ledger.history || [], monthKey, ledger.clearedAt || clearedAt, anchor);
      const monthEntries = totals.entries;
      if (monthEntries.length === 0) {
        setMessage(LANG === 'ur' ? `Ø§Ø³ Ù…Ø§Û Ù…ÛŒÚº Ú©ÙˆØ¦ÛŒ Ø±ÛŒÚ©Ø§Ø±Úˆ Ù†ÛÛŒÚºÛ”` : `No entries for this month.`);
        setBusy(false);
        return;
      }
      const paper = printPaperSize();
      const canvas = drawKhataStatementImage(customer, monthEntries, totals.closing, settings, { print: true, paper, monthLabel: totals.monthLabel, periodMonth: monthKey, carriedIn: totals.carriedIn, monthCredit: totals.monthCredit, monthPaid: totals.monthPaid });
      const printRoot = document.getElementById('print-root');
      if (!printRoot) throw new Error('Printing is not available on this device');
      printRoot.innerHTML = '';
      const img = document.createElement('img');
      img.className = 'bill-print-image paper-' + paper;
      img.src = canvas.toDataURL('image/png');
      printRoot.appendChild(img);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        window.print();
        setTimeout(() => { printRoot.innerHTML = ''; }, 1000);
      }));
      setMessage(LANG === 'ur' ? `${monthLabel} Ú©Ø§ Ú©Ú¾Ø§ØªÛ Ù¾Ø±Ù†Ù¹ Ú©Û’ Ù„ÛŒÛ’ Ø¨Ú¾ÛŒØ¬ Ø¯ÛŒØ§ Ú¯ÛŒØ§Û”` : `${monthLabel} statement sent to the printer.`);
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { loadLedger(true); }, [client, customer.id]);
  // Load full history when the cashier picks a specific month, so old months are visible too.
  useEffect(() => {
    if (monthFilter !== 'all' && !khataLedgerCache[customer.id]?.history?.length) {
      loadFullHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthFilter]);
  async function receivePayment(event) {
    if (event) event.preventDefault();
    setMessage('');
    if (!(Number(amount) > 0)) {
      setMessage(LANG === 'ur' ? 'Ù¾ÛÙ„Û’ Ø±Ù‚Ù… Ù„Ú©Ú¾ÛŒÚºØŒ ÛŒØ§ "Ù¾ÙˆØ±Ø§ Ø§ÙØ¯Ú¾Ø§Ø±" Ø¯Ø¨Ø§Ø¦ÛŒÚºÛ”' : 'Enter an amount first, or tap "Pay full amount".');
      return;
    }
    if (Number(amount) > Number(balance)) {
      setMessage(LANG === 'ur' ? `Ø±Ù‚Ù… Ø§ÙØ¯Ú¾Ø§Ø± Ú©Û’ Ø¨Ù‚Ø§ÛŒØ§ (${money(balance)}) Ø³Û’ Ø²ÛŒØ§Ø¯Û ÛÛ’Û”` : `Amount is more than the udhar balance (${money(balance)}).`);
      return;
    }
    setBusy(true);
    // Built before the request so the same body can be queued if there is no network.
    const payload = { amount: Number(amount) };
    if (payDate || payTime) {
      payload.atDate = payDate;
      payload.atTime = payTime;
    }
    try {
      const result = await client.post(`/api/customers/${customer.id}/payments`, payload);
      setBalance(result.balance);
      setAmount('');
      // The lifetime paid figure is updated here instead of re-downloading every customer, so the
      // receipt of the payment is not stuck waiting on a second, much bigger list request.
      setSummary(current => ({ ...current, totalPaid: Number(current.totalPaid || 0) + Number(result.payment.amount || 0) }));
      setMessage(LANG === 'ur' ? `${money(result.payment.amount)} ÙˆØµÙˆÙ„ ÛÙˆØ¦Û’Û” Ø¨Ù‚Ø§ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø±: ${money(result.balance)}Û”` : `Payment of ${money(result.payment.amount)} received. Remaining udhar: ${money(result.balance)}.`);
      refresh();
    } catch (err) {
      if (isNetworkFailure(err)) {
        // Received offline: take it off the balance on screen so the counter stays correct, and hold
        // the entry until the server can be reached. The same clientId goes out on every retry, so
        // the server cannot credit it twice.
        queueAction('payment', { customerId: customer.id, ...payload });
        setBalance(Math.max(0, round3((Number(balance) || 0) - Number(amount))));
        setAmount('');
        setMessage(offlineSavedMessage(Number(amount), 'payment'));
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  async function loadSummary() {
    try {
      const list = await client.get('/api/customers');
      const updated = list.find(item => item.id === customer.id);
      if (updated) setSummary({ creditPurchases: updated.creditPurchases || 0, totalPaid: updated.totalPaid || 0 });
    } catch (_) {}
  }
  async function addUdhar(event) {
    if (event) event.preventDefault();
    setMessage('');
    if (!(Number(udharForm.amount) > 0)) {
      setMessage(LANG === 'ur' ? 'Ù¾ÛÙ„Û’ Ø±Ù‚Ù… Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚºÛ”' : 'Enter the udhar amount first.');
      return;
    }
    setBusy(true);
    try {
      const payload = { amount: Number(udharForm.amount), note: udharForm.note.trim(), reference: udharForm.reference.trim() };
      if (udharDate || udharTime) {
        payload.atDate = udharDate;
        payload.atTime = udharTime;
      }
      const result = await client.post(`/api/customers/${customer.id}/udhar`, payload);
      setBalance(result.balance);
      setSummary(current => ({ ...current, creditPurchases: Number(current.creditPurchases || 0) + Number(result.entry.amount || 0) }));
      setUdharForm({ amount: '', note: '', reference: '' });
      setUdharDate(toDateInputValue(new Date().toISOString()));
      setUdharTime(toTimeInputValue(new Date().toISOString()));
      setUdharOpen(false);
      setMessage(LANG === 'ur'
        ? `${money(result.entry.amount)} Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ ÛÙˆ Ú¯ÛŒØ§Û” Ú©Ù„ Ø¨ÛŒÙ„Ù†Ø³: ${money(result.balance)}Û”`
        : `New udhar of ${money(result.entry.amount)} recorded. New balance: ${money(result.balance)}.`);
      refresh();
    } catch (err) {
      if (isNetworkFailure(err)) {
        // No internet: keep the entry on this device and show the new balance here, so the cashier
        // can carry on. It is sent to the server on its own once the network is back.
        queueAction('udhar', { customerId: customer.id, amount: Number(udharForm.amount), note: udharForm.note.trim(), reference: udharForm.reference.trim(), atDate: udharDate, atTime: udharTime });
        setBalance(Math.max(0, round3((Number(balance) || 0) + Number(udharForm.amount))));
        setUdharForm({ amount: '', note: '', reference: '' });
        setUdharOpen(false);
        setMessage(offlineSavedMessage(Number(udharForm.amount), 'udhar'));
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  async function clearUdhar() {
    const ok = await askConfirm(LANG === 'ur'
      ? `${customer.name} Ú©Ø§ Ù¾ÙˆØ±Ø§ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù„ÛŒØ± Ú©Ø±ÛŒÚºØŸ`
      : `Clear ALL udhar for ${customer.name}?`,
      LANG === 'ur'
      ? `Ø¨Ù‚ÛŒÛ: ${money(balance)}\n\nØ¨ÛŒÙ„Ù†Ø³ Ø±ÙˆÙ¾Û’ 0 ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§ Ø§ÙˆØ± ØªØ§Ø±ÛŒØ® Ù…ÛŒÚº "Ø§ÙØ¯Ú¾Ø§Ø± Ù…Ú©Ù…Ù„ Ú©Ù„ÛŒØ±" Ø¯Ø±Ø¬ ÛÙˆÚ¯Ø§Û”`
      : `Remaining: ${money(balance)}\n\nThe balance will become Rs 0 and this will be recorded as "Udhar cleared in full" in the history.`);
    if (!ok) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await client.post(`/api/customers/${customer.id}/clear-udhar`, {});
      setBalance(0);
      // Clearing starts a fresh book, so the lifetime totals on this screen restart from zero too.
      setSummary({ creditPurchases: 0, totalPaid: 0 });
      setMessage(LANG === 'ur' ? `Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù„ÛŒØ±Û” ${money(result.previousBalance)} Ø·Û’ ÛÙˆØ¦Û’Û” ØªØ§Ø±ÛŒØ® Ù…Ø­ÙÙˆØ¸Û”` : `Udhar cleared. ${money(result.previousBalance)} was settled. History preserved.`);
      refresh();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  // The month is read from the shop's local date, never the raw stored UTC string. Entries made in the
  // small hours (00:00â€“04:59 Pakistan) sit on the previous UTC day, so slicing the UTC value dropped
  // month-start udhar into the month before and the month select showed the wrong history.
  const monthKeyOf = at => toDateInputValue(at).slice(0, 7);
  const monthKeys = list => {
    const keys = {};
    (list || []).forEach(entry => { const k = monthKeyOf(entry.at); if (k) keys[k] = true; });
    const all = Object.keys(keys).sort();
    const nowK = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const bound = new Date();
    bound.setMonth(bound.getMonth() - 12);
    const boundK = `${bound.getFullYear()}-${String(bound.getMonth() + 1).padStart(2, '0')}`;
    const recent = all.filter(k => k <= nowK && k > boundK);
    return (recent.length ? recent : all).slice(-12).reverse();
  };
  async function reverseEntry(entry) {
    // Only real sales and payments can be voided; a hand-typed udhar stays as history, so no button.
    if (entry.type === 'udhar') return;
    const isSale = entry.type === 'sale';
    const verb = isSale ? t('reverseBill') : t('reversePayment');
    const detail = isSale
      ? LANG === 'ur' ? 'ÛŒÛ Ú¯Ø§Ú‘ÛŒ/Ø¨Ù„ ÙˆØ§Ù¾Ø³ Ù„ÙˆÙ¹Ø§Ø¦ÛŒ Ø¬Ø§Ø¦Û’ Ú¯ÛŒØŒ Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚ¯Ø§ Ø§ÙˆØ± Ø§ÙØ¯Ú¾Ø§Ø± Ø¨ÛŒÙ„Ù†Ø³ Ú©Ù… ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”' : 'This bill will be voided, stock restored and the udhaar balance reduced.'
      : LANG === 'ur' ? 'ÛŒÛ ÙˆØµÙˆÙ„ÛŒ Ú©Ø§Ù„Ø¹Ø¯Ù… ÛÙˆ Ú¯ÛŒ Ø§ÙˆØ± Ø±Ù‚Ù… Ø§ÙØ¯Ú¾Ø§Ø± Ø¨ÛŒÙ„Ù†Ø³ Ù…ÛŒÚº Ø¯ÙˆØ¨Ø§Ø±Û Ø´Ø§Ù…Ù„ ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯ÛŒÛ”' : 'This payment will be cancelled and the amount added back to the udhaar balance.';
    if (!await askConfirm(`${verb}?`, `${detail}\n\n${LANG === 'ur' ? 'ÛŒÛ ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û”' : 'This cannot be undone.'}`)) return;
    setBusy(true);
    setMessage('');
    try {
      if (isSale) {
        await client.post(`/api/sales/${entry.id}/void`, {});
      } else {
        await client.post(`/api/payments/${entry.id}/reverse`, {});
      }
      setMessage(LANG === 'ur' ? `${verb} Ù…Ú©Ù…Ù„Û” Ø¨ÛŒÙ„Ù†Ø³ Ø¯ÙˆØ¨Ø§Ø±Û Ø­Ø³Ø§Ø¨ ÛÙˆ Ú¯ÛŒØ§Û”` : `${verb} done. Balance recalculated.`);
      await loadLedger();
      // Reversing is rare; the lifetime totals can catch up in the background without holding the
      // screen after the balance and ledger already show the result.
      loadSummary();
      refresh();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  const when = at => new Date(at).toLocaleString('en-PK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  // History filters: a month, a date range and a time-of-day range, plus a one-tap clear. Dates and
  // times are compared in the shop's local time (the same values the rows show), so a payment listed
  // as "5 May, 3:20 pm" is found by 2026-05-05 and 15:00â€“16:00 regardless of the stored UTC string.
  const hasFilters = monthFilter !== 'all' || !!fromDate || !!toDate || !!fromTime || !!toTime;
  // A khata cleared in full starts a fresh book: by default only the entries after that moment are
  // shown, so no already-settled money reappears. Picking a month (or a date/time range) opens the
  // history on purpose, and then every entry that matches is listed, cleared or not.
  const clearedMs = clearedAt ? new Date(clearedAt).getTime() : null;
  const inCurrentBook = entry => clearedMs == null || new Date(entry.at).getTime() > clearedMs;
  const passesFilters = entry => {
    if (monthFilter !== 'all' && monthKeyOf(entry.at) !== monthFilter) return false;
    const day = toDateInputValue(entry.at);
    const time = toTimeInputValue(entry.at);
    if (fromDate && day && day < fromDate) return false;
    if (toDate && day && day > toDate) return false;
    if (fromTime && time && time < fromTime) return false;
    if (toTime && time && time > toTime) return false;
    return true;
  };
  const visibleEntries = entries ? (monthFilter !== 'all' ? history.filter(entry => passesFilters(entry)) : entries.filter(entry => passesFilters(entry) && (hasFilters || inCurrentBook(entry)))) : [];
  const clearFilters = () => { setMonthFilter('all'); setFromDate(''); setToDate(''); setFromTime(''); setToTime(''); };
  const monthCount = monthKey => visibleEntries.filter(e => monthKeyOf(e.at) === monthKey).length;
  // Once the customer has nothing left to pay, the whole khata reads as clear: the running totals are
  // shown as zero instead of old lifetime figures, so a settled account looks settled everywhere. The
  // dated history below is untouched and still comes back through the month/date/time filters.
  // !(x > 0) instead of x <= 0: a missing or not-yet-loaded balance arrives as null/undefined/NaN,
  // and <= 0 leaves NaN looking like a live balance, so a cleared account kept showing its old
  // lifetime figures. Anything that is not a positive balance now reads as settled.
  const settled = !(Number(balance) > 0);
  // The current-book rows only (everything after the last clearing). The latest bill and the whole
  // khata statement are read from these, so a settled account never re-sends money it already cleared.
  const currentBook = (entries || []).filter(inCurrentBook);
  // The newest bill on the khata, so the header can send it on WhatsApp the same way the POS tab does.
  // entries arrive newest-first, so the first live sale is the latest bill.
  const latestSale = currentBook.find(entry => entry.type === 'sale' && !entry.voided);
  // The header button sends the customer their whole khata as one picture - every udhar still owed and
  // the total left to pay - instead of a single newest bill. Cleared money is left out of it, so the
  // statement never asks again for a rupee the customer has already paid.
  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head profile-head' },
        h('div', { className: 'profile-top' },
          h('span', { className: 'avatar' }, initialsOf(customer.name)),
          h('div', { className: 'profile-title' },
            h('p', { className: 'eyebrow' }, t('udharKhataEyebrow')),
            h('h2', null, customer.name),
            h('small', { className: 'cust-uid' }, `#${customer.id}`),
            customer.phone && h('p', { className: 'subtitle' }, customer.phone))),
        h('div', { className: 'profile-actions' },
          customer.phone && latestSale
            ? h('button', { className: 'wa-btn', disabled: busy, onClick: () => shareBillAsImage(withPrevBalance(ledgerEntryToBill(latestSale, customer)), settings, customer, setMessage) }, t('whatsappBill'))
            : null,
          customer.phone && Number(balance) > 0
            ? h('button', { className: 'secondary', disabled: busy, onClick: () => shareKhataStatement(customer, currentBook, balance, settings, setMessage) }, LANG === 'ur' ? 'Ù…Ú©Ù…Ù„ Ú©Ú¾Ø§ØªÛ' : 'Full statement')
            : null,
          Number(balance) > 0
            ? h('button', { className: 'secondary', disabled: busy, onClick: () => printKhataStatement(customer, currentBook, balance, settings, setMessage) }, LANG === 'ur' ? 'Ú©Ú¾Ø§ØªÛ Ù¾Ø±Ù†Ù¹' : 'Print khata')
            : null,
          Number(balance) > 0 && monthKeys(history.length > 0 ? history : currentBook || []).length > 0
            ? h('div', { className: 'print-month-row' },
              h('select', {
                value: printMonth,
                onChange: e => setPrintMonth(e.target.value),
                className: 'print-month-select'
              }, h('option', { value: '', disabled: true }, LANG === 'ur' ? 'Ù…Ø§Û Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚº' : 'Select month'),
                monthKeys(history.length > 0 ? history : currentBook || []).map(monthKey => h('option', { key: monthKey, value: monthKey },
                  new Date(monthKey + '-01').toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })))),
              h('button', { className: 'secondary', disabled: busy || !printMonth, onClick: () => printMonthStatement(printMonth) }, LANG === 'ur' ? 'Ù…Ø§Û Ù¾Ø±Ù†Ù¹ Ú©Ø±ÛŒÚº' : 'Print month'))
            : null,
          h('span', { className: `badge ${Number(balance) > 0 ? 'warning' : 'success'}` }, Number(balance) > 0 ? `${t('udharBadge')} ${money(balance)}` : t('clearBadge')))),
      h('div', { className: 'profile-details' },
        h('div', null, h('span', null, t('hPhone')), h('b', null, customer.phone || '-')),
        h('div', null, h('span', null, t('hCnic')), h('b', null, customer.cnicMasked || '-')),
        h('div', null, h('span', null, t('phAddressOptional')), h('b', null, customer.address || '-')),
        h('div', null, h('span', null, t('creditLimitLabel')), h('b', null, money(customer.creditLimit))),
        h('div', { className: 'profile-products' },
          h('span', null, t('productLabel')),
          customerProductsList(customer).length
            ? h('div', { className: 'profile-product-chips' }, customerProductsList(customer).map((prod, index) =>
              h('span', { className: 'product-chip', key: `${prod.id || 'manual'}-${index}` }, `${prod.name}${productQtyLabel(prod)}`)))
            : h('b', null, '-'))),
      h('div', { className: 'khata-summary' },
        h('div', null, h('span', null, t('totalCreditPurchases')), h('strong', null, money(settled ? 0 : summary.creditPurchases))),
        h('div', null, h('span', null, t('totalPaidLabel')), h('strong', null, money(settled ? 0 : summary.totalPaid))),
        h('div', { className: 'khata-outstanding' }, h('span', null, t('currentOutstandingLabel')), h('strong', { style: Number(balance) > 0 ? { color: '#c0392b' } : { color: '#267152' } }, money(balance)))),
      !settled && h('small', { className: 'khata-summary-note' }, t('lifetimeTotalsNote')),
      message && h('div', { className: 'notice' }, message),
      canManageUdhar
        ? h('button', {
            type: 'button',
            className: 'secondary khata-udhar-toggle' + (udharOpen ? ' open' : ''),
            disabled: busy,
            onClick: () => setUdharOpen(open => !open)
          }, udharOpen ? t('closeAddUdhar') : t('addNewUdhar'))
        : null,
      canManageUdhar && udharOpen
        ? h('form', { className: 'payment-form khata-udhar-form', onSubmit: addUdhar },
            h('input', { type: 'number', min: '1', step: 'any', required: true, placeholder: t('udharAmountPh'), value: udharForm.amount, onChange: e => setUdharForm({ ...udharForm, amount: e.target.value }) }),
            h('input', { type: 'text', placeholder: t('udharNotePh'), value: udharForm.note, onChange: e => setUdharForm({ ...udharForm, note: e.target.value }) }),
            h('input', { type: 'text', placeholder: t('udharReferencePh'), value: udharForm.reference, onChange: e => setUdharForm({ ...udharForm, reference: e.target.value }) }),
            h('input', { type: 'date', value: udharDate, onChange: e => setUdharDate(e.target.value), title: t('udharDateTitle') }),
            h('input', { type: 'time', value: udharTime, onChange: e => setUdharTime(e.target.value), title: t('udharTimeTitle') }),
            h('button', { type: 'submit', className: 'primary', disabled: busy || !(Number(udharForm.amount) > 0) }, t('saveUdharBtn')))
        : null,
      canManageUdhar
        ? h('form', { className: 'payment-form khata-pay-form', onSubmit: receivePayment },
            h('input', { type: 'number', min: '1', step: 'any', placeholder: `${t('payUdharMax')} ${money(balance)}`, value: amount, onChange: e => setAmount(e.target.value) }),
            h('input', { type: 'date', value: payDate, onChange: e => setPayDate(e.target.value), title: t('hPaymentDate') }),
            h('input', { type: 'time', value: payTime, onChange: e => setPayTime(e.target.value), title: t('hPaymentTime') }),
            h('button', { type: 'button', className: 'primary', disabled: !(Number(balance) > 0) || busy, onClick: function() { setAmount(String(Math.round(Number(balance) || 0))); } }, t('payFullAmount')),
            h('button', { type: 'submit', className: 'primary', disabled: !(Number(balance) > 0) || busy }, t('payUdhar')),
            h('button', { type: 'button', className: 'danger-btn', disabled: !(Number(balance) > 0) || busy, onClick: clearUdhar }, t('clearUdharBtn')))
        : h('div', { className: 'notice' }, t('udharNeedsManager')),
      h('div', { className: 'ledger-list' },
        entries === null ? h('p', { className: 'empty-copy' }, t('loading')) :
        entries.length === 0 ? h('p', { className: 'empty-copy' }, t('noUdharHistory')) :
        h('div', null,
          h('div', { className: 'ledger-filter' },
            h('select', { value: monthFilter, onChange: e => setMonthFilter(e.target.value) },
              h('option', { value: 'all' }, t('allMonths')),
              monthKeys(history.length > 0 ? history : entries).map(monthKey => h('option', { key: monthKey, value: monthKey },
                new Date(monthKey + '-01').toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })))),
            hasFilters ? h('button', { type: 'button', className: 'secondary small', onClick: clearFilters }, t('clearFiltersBtn')) : null,
            h('span', { className: 'ledger-balance-tip' }, `${t('currentOutstandingLabel')}: ${money(balance)}`)),
          h('div', { className: 'ledger-range' },
            h('label', null, h('span', null, t('fromDateLabel')), h('input', { type: 'date', value: fromDate, max: toDate || undefined, onChange: e => setFromDate(e.target.value) })),
            h('label', null, h('span', null, t('toDateLabel')), h('input', { type: 'date', value: toDate, min: fromDate || undefined, onChange: e => setToDate(e.target.value) })),
            h('label', null, h('span', null, t('fromTimeLabel')), h('input', { type: 'time', value: fromTime, onChange: e => setFromTime(e.target.value) })),
            h('label', null, h('span', null, t('toTimeLabel')), h('input', { type: 'time', value: toTime, onChange: e => setToTime(e.target.value) }))),
          visibleEntries.length === 0 ? h('p', { className: 'empty-copy' }, t('noEntriesMatch')) :
          monthKeys(visibleEntries).map(monthKey =>
            h('div', { className: 'ledger-month', key: monthKey },
              h('div', { className: 'ledger-month-head' },
                h('strong', null, new Date(monthKey + '-01').toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })),
                h('span', null, `${monthCount(monthKey)} ${t('billWord')}`)),
              visibleEntries.filter(e => monthKeyOf(e.at) === monthKey).map(entry => {
                const canReverse = user && (user.role === 'Admin' || user.role === 'Manager');
                 const isCreditEntry = entry.type !== 'payment';
                 return h('div', { className: `ledger-entry ${entry.type}`, key: entry.id },
                   h('div', { className: 'entry-info' },
                     h('strong', null, entry.type === 'sale'
                       ? `${t('creditSaleEntry')} ${entry.invoiceNo}`
                       : entry.type === 'udhar'
                         ? `${t('udharEntryLabel')}${entry.note ? ' - ' + entry.note : ''}`
                         : `${t('paymentReceived')}${entry.invoiceNo ? ' (' + entry.invoiceNo + ')' : ''}${entry.note && !entry.invoiceNo ? ' - ' + entry.note : ''}`),
                     // A bill the customer settled at the counter is on the khata for the record, but
                     // it added no udhar - saying so keeps the statement from looking like it grew.
                     entry.type === 'sale' && entry.paidInFull ? h('small', { className: 'entry-settled' }, t('fullyPaid')) : null,
                     entry.products && h('small', null, entry.products),
                     h('small', null, `${when(entry.at)}${entry.createdBy ? ' - ' + entry.createdBy : ''}${entry.reference ? ' - ' + t('refPrefix') + ' ' + entry.reference : ''}${entry.note && entry.invoiceNo ? ' - ' + entry.note : ''}`)),
                   h('div', { className: 'entry-amounts' },
                     // Money already shown on the bill row as "paid at billing" is listed here for the
                     // record only, so it must not print a second minus sign against the balance.
                     (entry.type === 'sale' && entry.paidInFull) || entry.paidAtBilling
                       ? h('b', { className: 'amount-paid' }, money(entry.amount))
                       : h('b', { className: isCreditEntry ? 'amount-due' : 'amount-paid' }, `${isCreditEntry ? '+' : '-'}${money(entry.amount)}`),
                     h('span', { className: 'entry-balance' }, `${t('balanceForCustomer')} ${money(balanceAfter[entry.id] ?? balance)}`)),
                   h('div', { className: 'entry-actions' },
                     // Printing a past bill does not depend on the balance, so this sits beside the
                     // WhatsApp button for every sale rather than only while something is owed.
                     entry.type === 'sale'
                       ? h('button', { className: 'secondary small entry-print', disabled: busy, onClick: () => printBillImage(withPrevBalance(ledgerEntryToBill(entry, customer)), settings, customer, setMessage) }, t('printBill'))
                       : null,
entry.type === 'sale' && customer.phone && Number(balance) > 0
                     ? h('button', { className: 'wa-btn entry-wa', onClick: () => shareBillAsImage(withPrevBalance(ledgerEntryToBill(entry, customer)), settings, customer, setMessage) }, t('whatsappBill'))
                     : null,
                     canReverse && entry.type !== 'udhar'
                       ? h('button', { className: 'danger-btn small entry-reverse', disabled: busy, onClick: () => reverseEntry(entry) },
                         entry.type === 'sale' ? t('reverseBill') : t('reversePayment'))
                       : null));
                }))))),
      h('div', { className: 'success-actions no-print' }, h('button', { className: 'primary', onClick: onClose }, t('close'))))),
    document.body);
}

// Two fields is all a counter needs mid-bill: who it is, and a number to send the bill to later.
// The full customer form stays on the customers page for CNIC, address and credit limit.
function QuickAddCustomerModal({ name: initialName, client, onSaved, onClose }) {
  const [name, setName] = useState(initialName || '');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // React.useRef, not a bare useRef: only useState/useMemo/useEffect are destructured at the top of this
  // file, and the bare name threw a ReferenceError the moment this modal opened - which blanked the
  // whole screen every time the cashier added a customer from the POS search.
  const nameRef = React.useRef(null);

  useEffect(() => {
    if (nameRef.current) nameRef.current.focus();
  }, []);

  async function save(event) {
    if (event) event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setMessage(LANG === 'ur' ? 'Ù¾ÛÙ„Û’ Ù†Ø§Ù… Ù„Ú©Ú¾ÛŒÚºÛ”' : 'Enter the customer name first.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const created = await client.post('/api/customers', { name: trimmed, phone: phone.trim() });
      onSaved(created);
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('form', { className: 'modal-card quick-add-customer', onClick: function(e) { e.stopPropagation(); }, onSubmit: save },
      h('h3', null, t('addNewCustomer')),
      h('label', null, t('customerLabel'),
        h('input', { ref: nameRef, value: name, onChange: e => setName(e.target.value), placeholder: t('customerNamePh'), autoComplete: 'off' })),
      h('label', null, `${t('phoneLabel')} (${t('optionalWord')})`,
        h('input', { value: phone, onChange: e => setPhone(e.target.value), placeholder: '03xx-xxxxxxx', inputMode: 'tel', autoComplete: 'off' })),
      h('p', { className: 'hint' }, t('quickAddNote')),
      message && h('div', { className: 'notice danger' }, message),
      h('div', { className: 'success-actions' },
        h('button', { type: 'button', className: 'secondary', onClick: onClose }, t('close')),
        h('button', { type: 'submit', className: 'primary', disabled: busy }, busy ? t('savingWord') : t('saveAndUse'))))),
    document.body);
}

function CustomerEditModal({ customer, client, refresh, canEditUdhar, onClose, products }) {
  const init = {
    name: customer.name || '',
    phone: customer.phone || '',
    customerCode: customer.customerCode || '',
    cnic: '',
    address: customer.address || '',
    creditLimit: customer.creditLimit || 0,
    udhaarTotal: Number(customer.creditPurchases || 0),
    udhaarPaid: Number(customer.totalPaid || 0),
    paymentDate: customer.lastPaymentAt ? toDateInputValue(customer.lastPaymentAt) : '',
    paymentTime: customer.lastPaymentAt ? toTimeInputValue(customer.lastPaymentAt) : '',
    products: customerProductsList(customer).map(product => ({
      ...product,
      qty: Number(product.qty) || 1,
      unit: product.unit || '',
      // Remember the product's own unit so switching to gram later re-prices correctly.
      baseUnit: product.baseUnit || product.unit || '',
      price: Number(product.price) || 0
    })),
    manualMode: false
  };
  const [form, setForm] = useState(init);
  const [productSearch, setProductSearch] = useState('');
  const [manualDraft, setManualDraft] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualUnit, setManualUnit] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [extraUdharOpen, setExtraUdharOpen] = useState(false);
  const [extraUdhar, setExtraUdhar] = useState({ amount: '', note: '', reference: '' });
  const [extraUdharDate, setExtraUdharDate] = useState(toDateInputValue(new Date().toISOString()));
  const [extraUdharTime, setExtraUdharTime] = useState(toTimeInputValue(new Date().toISOString()));
  // What one picked product adds to the udhar: its rate in the chosen unit times the quantity.
  // A line with no price (a name typed by hand) adds nothing, so the total never moves on its own.
  const productValue = product => {
    if (!product) return 0;
    const base = Number(product.price) || 0;
    if (!(base > 0)) return 0;
    const rate = rateForUnit(base, product.unit, product.baseUnit || product.unit);
    return round3(rate * (Number(product.qty) || 0));
  };
  // Names the products behind the entry so the khata line reads as goods, not a bare number.
  const productUdharNote = (amount, products, before) => {
    const was = new Set(before.map(p => `${p.id || 'manual'}|${p.name}|${p.qty}|${p.unit}`));
    const added = products
      .filter(p => !was.has(`${p.id || 'manual'}|${p.name}|${p.qty}|${p.unit}`))
      .map(p => `${p.name}${productQtyLabel(p)}`.trim())
      .filter(Boolean);
    const list = added.length ? added.join(', ') : t('productLabel');
    return LANG === 'ur' ? `${list} â€” ${money(amount)}` : `${list} - ${money(amount)}`;
  };
  // The product list is kept separate from the udhar total. Adding a priced product is not a silent
  // edit of a stored number, it is a dated entry in the khata, so the total on the form stays exactly
  // where the cashier left it and the addition is sent on its own below.
  const applyProductChange = (old, products) => ({ ...old, products });
  const remaining = Math.max(0, (Number(form.udhaarTotal) || 0) - (Number(form.udhaarPaid) || 0));
  // What the picked products are worth. Each row re-prices from its own product rate whenever the
  // unit changes, so picking a product in grams never charges the per-kilo rate. This is the same
  // figure that is added into the udhar total when a product is added, changed or removed.
  const productsTotal = round3(form.products.reduce((sum, product) => sum + productValue(product), 0));
  // What saving will actually record: only a rise in the products is a new purchase. A lower figure
  // is the profile list being tidied up, not goods being taken back, so it never touches the ledger.
  const pendingProductValue = canEditUdhar
    ? Math.max(0, round3(productsTotal - init.products.reduce((sum, product) => sum + productValue(product), 0)))
    : 0;
  const addedProductIds = new Set(form.products.filter(p => p.id).map(p => p.id));
  const productHits = productSearch.trim()
    ? (products || []).filter(prod => !addedProductIds.has(prod.id) && `${prod.name || ''} ${prod.category || ''} ${prod.sku || ''}`.toLowerCase().includes(productSearch.trim().toLowerCase())).slice(0, 6)
    : [];
  const productSelected = form.products.length > 0;
  function addProduct(prod) {
      if (addedProductIds.has(prod.id)) return;
      // Carry the product's price and its own unit across, so the picked product adds its price to the
      // udhar total instead of showing up as a nameless line.
      setForm(old => applyProductChange(old, [...old.products, {
        id: prod.id,
        name: prod.name,
        manual: false,
        qty: 1,
        unit: prod.unit || '',
        baseUnit: prod.unit || '',
        price: Number(prod.price) || 0
      }]));
      setProductSearch('');
      setManualDraft('');
    }
  // Pressing Enter on the product search either picks the single matching catalogue product, or adds
  // the typed words as a new manual product line with qty 1 and price 0, so the counter never has to
  // click a mouse to keep billing.
  function onProductSearchKeyDown(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const term = productSearch.trim();
    if (!term) return;
    if (productHits.length === 1) {
      addProduct(productHits[0]);
    } else {
      setForm(old => ({
        ...old,
        manualMode: false,
        products: old.products.some(p => !p.id && p.manual && p.name.toLowerCase() === term.toLowerCase())
          ? old.products
          : [...old.products, { id: null, name: term, manual: true, qty: 1, unit: '', baseUnit: '', price: 0 }]
      }));
      setProductSearch('');
      setManualDraft('');
    }
  }
  function openManual() {
    setForm(old => ({ ...old, manualMode: true }));
    setManualDraft('');
    setManualQty('1');
    setManualUnit('');
    setManualPrice('');
  }
  function commitManual() {
    const name = manualDraft.trim();
    if (!name) return;
    const price = Number(manualPrice) || 0;
    const unit = manualUnit.trim();
    const qty = Math.max(0, Number(manualQty)) || 1;
    setForm(old => ({
      ...old,
      manualMode: false,
      products: old.products.some(p => !p.id && p.manual && p.name.toLowerCase() === name.toLowerCase())
        ? old.products
        : [...old.products, { id: null, name, manual: true, qty, unit, baseUnit: unit, price }]
    }));
    setManualDraft('');
    setManualQty('1');
    setManualUnit('');
    setManualPrice('');
  }
  function cancelManual() {
    setForm(old => ({ ...old, manualMode: false }));
    setManualDraft('');
    setManualQty('1');
    setManualUnit('');
    setManualPrice('');
  }
    function removeProduct(index) {
      setForm(old => applyProductChange(old, old.products.filter((_, i) => i !== index)));
    }
    function setProductQty(index, qty) {
      setForm(old => applyProductChange(old, old.products.map((p, i) => i === index ? { ...p, qty } : p)));
    }
    // A remembered product has no catalogue rate, so the cashier types one here. It feeds the same
    // productValue() the picked products use, which is what lets it reach the khata on save.
    function setProductPrice(index, price) {
      setForm(old => applyProductChange(old, old.products.map((p, i) => i === index ? { ...p, price } : p)));
    }
    function setProductUnit(index, unit) {
      // Keep the physical amount and re-price it from the product's own rate: 2 kg at Rs 100/kg
      // becomes 2000 gram at Rs 0.05/g, so the udhar total does not jump.
      setForm(old => {
        const next = old.products.map((p, i) => {
          if (i !== index) return p;
          const baseUnit = p.baseUnit || p.unit;
          // Do not guess a conversion between different kinds of unit; the dropdown only offers
          // compatible ones, so this only guards values loaded from an old record.
          if (unitDimension(p.unit) && unitDimension(baseUnit) && unitDimension(unit)
            && unitDimension(unit) !== unitDimension(baseUnit)) return p;
          const factor = unitToBase(p.unit, baseUnit);
          const nextFactor = unitToBase(unit, baseUnit);
          return { ...p, unit, qty: round3((Number(p.qty) || 0) * (factor / (nextFactor || 1))) };
        });
        return applyProductChange(old, next);
      });
    }

  // Same append-only endpoint the Khata uses, so a udhar typed here shows up in the ledger and in
  // sync exactly like one typed there - the two screens can never disagree.
  async function addExtraUdhar(event) {
    if (event) event.preventDefault();
    setMessage('');
    if (!(Number(extraUdhar.amount) > 0)) {
      setMessage(LANG === 'ur' ? 'Ù¾ÛÙ„Û’ Ø±Ù‚Ù… Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚºÛ”' : 'Enter the udhar amount first.');
      return;
    }
    setBusy(true);
    // Built before the request so the same body can be queued if there is no network.
    const payload = {
      amount: Number(extraUdhar.amount),
      note: extraUdhar.note.trim(),
      reference: extraUdhar.reference.trim()
    };
    if (extraUdharDate || extraUdharTime) {
      payload.atDate = extraUdharDate;
      payload.atTime = extraUdharTime;
    }
    try {
      const result = await client.post(`/api/customers/${customer.id}/udhar`, payload);
      setExtraUdhar({ amount: '', note: '', reference: '' });
      setExtraUdharDate(toDateInputValue(new Date().toISOString()));
      setExtraUdharTime(toTimeInputValue(new Date().toISOString()));
      setExtraUdharOpen(false);
      // Keep the form's Total Credit in step with the entry just recorded - the offline path below
      // does the same. Without it the refreshed customer carries the new total while this form still
      // holds the old one, and the next Save writes the stale number back and silently drops the
      // manual udhar the cashier just added.
      setForm(old => ({ ...old, udhaarTotal: round3((Number(old.udhaarTotal) || 0) + Number(result.entry.amount)) }));
      setMessage(LANG === 'ur'
        ? `${money(result.entry.amount)} Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ ÛÙˆ Ú¯ÛŒØ§Û” Ú©Ù„ Ø¨ÛŒÙ„Ù†Ø³: ${money(result.balance)}Û”`
        : `New udhar of ${money(result.entry.amount)} recorded. New balance: ${money(result.balance)}.`);
      refresh();
    } catch (err) {
      if (isNetworkFailure(err)) {
        queueAction('udhar', { customerId: customer.id, ...payload });
        setExtraUdhar({ amount: '', note: '', reference: '' });
        setExtraUdharOpen(false);
        setForm(form => ({ ...form, udhaarTotal: round3((Number(form.udhaarTotal) || 0) + Number(payload.amount)) }));
        setMessage(offlineSavedMessage(Number(payload.amount), 'udhar'));
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setMessage('');
    setBusy(true);
    // Built before the request so the same edit can be queued if there is no network.
    const payload = { name: form.name, customerCode: form.customerCode || '', phone: form.phone, address: form.address, creditLimit: Number(form.creditLimit || 0) };
    if (form.cnic.trim()) payload.cnic = form.cnic.trim();
    if (canEditUdhar) {
      if (Number(form.udhaarTotal) !== init.udhaarTotal || Number(form.udhaarPaid) !== init.udhaarPaid) {
        payload.udhaarTotal = Math.max(0, Number(form.udhaarTotal) || 0);
        payload.udhaarPaid = Math.max(0, Math.min(Number(form.udhaarPaid) || 0, Number(payload.udhaarTotal)));
      }
      if (form.paymentDate !== init.paymentDate || form.paymentTime !== init.paymentTime) {
        if (form.paymentDate) payload.paymentDate = form.paymentDate;
        if (form.paymentTime) payload.paymentTime = form.paymentTime;
      }
    }
    // Carry the per-unit price so a picked product contributes a real amount to the udhar, not
    // just a name in the profile list.
    payload.products = form.products.map(product => {
      const baseUnit = product.baseUnit || product.unit;
      return {
        id: product.id || '',
        name: product.name || '',
        manual: Boolean(!product.id),
        qty: Math.max(0, Number(product.qty) || 1),
        unit: String(product.unit || '').trim(),
        baseUnit: String(baseUnit || '').trim(),
        price: rateForUnit(product.price, product.unit, baseUnit)
      };
    });
    // A priced product added on this form is a real credit purchase, so it is recorded as a dated
    // udhar entry instead of quietly rewriting a stored total. It is a separate request field, which
    // is what lets the ledger show it under the day it happened.
    if (canEditUdhar && pendingProductValue > 0) {
      const pickedAt = new Date().toISOString();
      payload.productUdhar = {
        amount: pendingProductValue,
        note: productUdharNote(pendingProductValue, form.products, init.products),
        // Dated to the moment the goods were added on this form. It must not borrow the customer's
        // last payment date - the two are unrelated and that put the purchase on the wrong day.
        atDate: toDateInputValue(pickedAt),
        atTime: toTimeInputValue(pickedAt),
        // Fixed before the request so a queued offline replay carries the same id and cannot add
        // the amount a second time when it eventually syncs.
        clientId: `productUdhar_${Date.now()}_${Math.floor(Math.random() * 1e6)}`
      };
    }
    // A hand-written amount still sitting in "Add New Udhaar" joins this save instead of being lost
    // when the cashier presses Save, so a remembered product and the money typed beside it both reach
    // the khata and add up. Posting it clears the field, so an amount already sent cannot double up.
    const moneyAmount = canEditUdhar ? Number(extraUdhar.amount) || 0 : 0;
    const moneyPayload = moneyAmount > 0 ? {
      amount: moneyAmount,
      note: extraUdhar.note.trim(),
      reference: extraUdhar.reference.trim(),
      ...(extraUdharDate || extraUdharTime ? { atDate: extraUdharDate, atTime: extraUdharTime } : {})
    } : null;
    try {
      const saved = await client.put(`/api/customers/${customer.id}`, payload);
      let moneyEntry = null;
      if (moneyPayload) {
        const moneySaved = await client.post(`/api/customers/${customer.id}/udhar`, moneyPayload);
        moneyEntry = moneySaved && moneySaved.entry;
      }
      const entry = saved && saved.productUdharEntry;
      const addedUdhar = round3((entry ? Number(entry.amount) || 0 : 0) + (moneyEntry ? Number(moneyEntry.amount) || 0 : 0));
      setMessage(addedUdhar > 0
        ? (LANG === 'ur'
          ? `Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û” ${money(addedUdhar)} Ú©Ø§ Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ ÛÙˆ Ú¯ÛŒØ§Û”`
          : `Saved. ${money(addedUdhar)} recorded as new udhar.`)
        : (LANG === 'ur' ? 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”' : 'Saved.'));
      await refresh();
      onClose();
    } catch (err) {
      if (isNetworkFailure(err)) {
        // Keep the edit on this device and close the form, so the counter can carry on. Sending the
        // same fields again later gives the same result on the server, and the dated udhar entry goes
        // in with it under its own clientId.
        queueAction('customer', { customerId: customer.id, ...payload });
        if (moneyPayload) queueAction('udhar', { customerId: customer.id, ...moneyPayload });
        setMessage(LANG === 'ur'
          ? 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û” ÛŒÛ ØªØ¨Ø¯ÛŒÙ„ÛŒ Ø§Ù†ØªØ±Ù†Øª Ø¢Ù†Û’ Ù¾Ø± Ø®ÙˆØ¯Ú©Ø§Ø± Ø·ÙˆØ± Ù¾Ø± Ø³Ù†Ú© ÛÙˆ Ú¯Ø¦ÛŒÛ”'
          : 'Saved on this device. It will sync automatically when the internet returns.');
        setTimeout(onClose, 1200);
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }

  const productPicker = h('div', { className: 'product-picker' },
    productSelected && h('div', { className: 'selected-product' },
      h('div', { className: 'product-chip-list' }, form.products.map((prod, index) => {
        const rowRate = rateForUnit(prod.price, prod.unit, prod.baseUnit || prod.unit);
        return h('span', { className: 'chip-item', key: `${prod.id || 'manual'}-${index}` },
          h('span', { className: `product-chip${prod.manual ? ' manual' : ''}` },
            `${prod.name}${productQtyLabel(prod)}`,
            h('input', { type: 'number', min: '0', step: 'any', className: 'chip-price', title: t('rateLabel'), placeholder: '0', value: Number(prod.price) > 0 ? prod.price : '', onChange: e => setProductPrice(index, e.target.value) }),
            h('input', { type: 'number', min: '1', step: 'any', className: 'chip-qty', value: Number(prod.qty || 1), onChange: e => setProductQty(index, e.target.value) }),
            prod.manual
              ? h('input', { type: 'text', list: 'manual-unit-list', className: 'chip-unit', placeholder: t('unitLabelWord'), title: t('unitLabelWord'), value: prod.unit || '', onChange: e => setProductUnit(index, e.target.value) })
              : h('select', { className: 'chip-unit', value: prod.unit || '', onChange: e => setProductUnit(index, e.target.value) },
                  !UNITS.some(unit => unit.value === prod.unit) && prod.unit
                    ? h('option', { value: prod.unit, key: 'custom' }, prod.unit)
                    : null,
                  unitsForBase(prod.baseUnit).map(unit => h('option', { value: unit.value, key: unit.value }, unitLabel(unit.value)))),
            Number(prod.price) > 0
              ? h('span', { className: 'chip-amount' }, `${moneyRate(rowRate * (Number(prod.qty) || 0))}`)
              : null),
          h('button', { type: 'button', className: 'chip-remove', title: t('clearProduct'), onClick: () => removeProduct(index) }, 'Ã—'));
      })),
      // Spells out what saving is about to do, so a product that no longer nudges the total on the
      // form does not look like it was ignored.
      Number(pendingProductValue) > 0
        ? h('p', { className: 'hint chip-total' }, LANG === 'ur'
          ? `Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ ÛÙˆ Ú¯Ø§: ${moneyRate(pendingProductValue)}`
          : `Will be added to udhar on save: ${moneyRate(pendingProductValue)}`)
        : Number(productsTotal) > 0
          ? h('p', { className: 'hint chip-total' }, `${t('productLabel')}: ${moneyRate(productsTotal)}`)
          : null),
    !form.manualMode && h('input', {
      key: 'search',
      className: 'product-search',
      placeholder: t('searchProducts'),
      value: productSearch,
      onChange: e => setProductSearch(e.target.value),
      onKeyDown: onProductSearchKeyDown
    }),
    productHits.length > 0 && h('div', { className: 'product-match-list', key: 'matches' }, productHits.map(prod =>
      h('button', {
        key: prod.id,
        type: 'button',
        className: 'product-match',
        onClick: () => addProduct(prod)
      },
        h('span', { className: 'product-match-name' },
          h('strong', null, prod.name),
          h('small', null, [prod.category, prod.sku].filter(Boolean).join(' Â· ') || t('productLabel'))),
        h('span', { className: 'product-match-right' },
          // The rate is shown before picking so the cashier can choose the right product and see what it
          // will add to the udhar; the picked chip then keeps showing the running amount.
          Number(prod.price) > 0
            ? h('span', { className: 'product-match-price' }, `${money(prod.price)}/${rateBasisLabel(prod, prod)}`)
            : null,
          h('span', { className: 'add-tag' }, t('add')))))),
    productSearch.trim() && productHits.length === 0 && !form.manualMode && h('p', { className: 'hint', key: 'none' }, t('noMatchingProducts')),
    !form.manualMode && h('button', { type: 'button', className: 'secondary', key: 'manual-btn', onClick: openManual }, t('addProductManually')),
    form.manualMode && h('div', { className: 'manual-row', key: 'manual-row' },
      h('input', { placeholder: t('productName'), value: manualDraft, onChange: e => setManualDraft(e.target.value), autoFocus: true }),
      h('input', { type: 'number', min: '0', step: 'any', className: 'manual-qty', title: t('qtyShort'), placeholder: t('qtyShort'), value: manualQty, onChange: e => setManualQty(e.target.value) }),
      h('input', { type: 'text', list: 'manual-unit-list', className: 'manual-unit', title: t('unitLabelWord'), placeholder: t('unitLabelWord'), value: manualUnit, onChange: e => setManualUnit(e.target.value) }),
      h('input', { type: 'number', min: '0', step: 'any', className: 'manual-price', title: t('rateLabel'), placeholder: t('rateLabel'), value: manualPrice, onChange: e => setManualPrice(e.target.value) }),
      h('button', { type: 'button', className: 'primary', onClick: commitManual }, t('add')),
      h('button', { type: 'button', className: 'secondary', onClick: cancelManual }, t('cancelLabel'))),
    h('datalist', { id: 'manual-unit-list', key: 'manual-units' }, MANUAL_UNIT_SUGGESTIONS.map(unit => h('option', { key: unit, value: unit }))),
    productSelected && h('p', { className: 'hint', key: 'hint' }, t('productPickHint')));

  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata edit-khata', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head' },
        h('div', null, h('p', { className: 'eyebrow' }, t('udharKhataEyebrow')), h('h2', null, `${t('editLabel')}: ${customer.name}`)),
        h('span', { className: `badge ${Number(customer.balance) > 0 ? 'warning' : 'success'}` }, Number(customer.balance) > 0 ? `${t('udharBadge')} ${money(customer.balance)}` : t('clearBadge'))),
      message && h('div', { className: 'notice' }, message),
      h('form', { className: 'edit-form', onSubmit: save },
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hName')), h('input', { value: form.name, onChange: e => setForm({ ...form, name: e.target.value }), required: true })),
          h('div', null, h('label', null, t('hPhone')), h('input', { value: form.phone, onChange: e => setForm({ ...form, phone: e.target.value }) })),
          h('div', null, h('label', null, t('hCnic')), h('input', { value: form.cnic, placeholder: customer.cnicMasked || t('phCnicOptional'), onChange: e => setForm({ ...form, cnic: e.target.value }) })),
          h('div', null, h('label', null, t('phCustomerCode')), h('input', { value: form.customerCode, placeholder: t('phCustomerCode'), onChange: e => setForm({ ...form, customerCode: e.target.value }) }))),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('phAddressOptional')), h('input', { value: form.address, onChange: e => setForm({ ...form, address: e.target.value }) })),
          h('div', null, h('label', null, t('creditLimitLabel')), h('input', { type: 'number', min: '0', value: form.creditLimit, onChange: e => setForm({ ...form, creditLimit: e.target.value }) }))),
        h('div', { className: 'section-label' }, t('productLabel')),
        productPicker,
        canEditUdhar && h('div', { className: 'section-label' }, t('udharKhataEyebrow')),
        canEditUdhar && h('button', {
          type: 'button',
          className: 'secondary khata-udhar-toggle' + (extraUdharOpen ? ' open' : ''),
          disabled: busy,
          onClick: () => setExtraUdharOpen(open => !open)
        }, extraUdharOpen ? t('closeAddUdhar') : t('addNewUdhar')),
        // A <div>, not a <form>. A nested form inside the edit form made one tap fire both this udhar
        // save and the main customer save at once (the submit bubbled out), and browsers reject a
        // <form> inside a <form> outright - which is what broke saving here. The amount is still
        // checked in addExtraUdhar before anything is sent.
        canEditUdhar && extraUdharOpen && h('div', { className: 'payment-form khata-udhar-form' },
          h('input', { type: 'number', min: '1', step: 'any', placeholder: t('udharAmountPh'), value: extraUdhar.amount, onChange: e => setExtraUdhar({ ...extraUdhar, amount: e.target.value }) }),
          h('input', { type: 'text', placeholder: t('udharNotePh'), value: extraUdhar.note, onChange: e => setExtraUdhar({ ...extraUdhar, note: e.target.value }) }),
          h('input', { type: 'text', placeholder: t('udharReferencePh'), value: extraUdhar.reference, onChange: e => setExtraUdhar({ ...extraUdhar, reference: e.target.value }) }),
          h('input', { type: 'date', value: extraUdharDate, onChange: e => setExtraUdharDate(e.target.value), title: t('udharDateTitle') }),
          h('input', { type: 'time', value: extraUdharTime, onChange: e => setExtraUdharTime(e.target.value), title: t('udharTimeTitle') }),
          h('button', { type: 'button', className: 'primary', disabled: busy || !(Number(extraUdhar.amount) > 0), onClick: addExtraUdhar }, t('saveUdharBtn'))),
        canEditUdhar && Number(extraUdhar.amount) > 0 && h('p', { className: 'hint' }, LANG === 'ur'
          ? `ÛŒÛ ${money(Number(extraUdhar.amount))} Ø¨Ú¾ÛŒ Save Ø¯Ø¨Ø§Ù†Û’ Ù¾Ø± Ø§ÙØ¯Ú¾Ø§Ø± Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”`
          : `This ${money(Number(extraUdhar.amount))} will also be added to udhar when you press Save.`),
        canEditUdhar && h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hTotalCredit')), h('input', { type: 'number', min: '0', value: form.udhaarTotal, onChange: e => setForm({ ...form, udhaarTotal: e.target.value }) })),
          h('div', null, h('label', null, t('hTotalPaid')), h('input', { type: 'number', min: '0', value: form.udhaarPaid, onChange: e => setForm({ ...form, udhaarPaid: e.target.value }) })),
          h('div', { className: 'remaining-row' }, h('label', null, t('remaining')), h('strong', null, money(remaining)))),
        canEditUdhar && h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hPaymentDate')), h('input', { type: 'date', value: form.paymentDate, onChange: e => setForm({ ...form, paymentDate: e.target.value }) })),
          h('div', null, h('label', null, t('hPaymentTime')), h('input', { type: 'time', value: form.paymentTime, onChange: e => setForm({ ...form, paymentTime: e.target.value }) }))),
        canEditUdhar && h('p', { className: 'hint' }, LANG === 'ur'
          ? 'Ù†ÙˆÙ¹: Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø§ÙˆÙ¾Ø± "Ù†ÛŒØ§ Ø§ÙØ¯Ú¾Ø§Ø± Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚº" Ø³Û’ Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚºØŒ ÛŒØ§ Ø±Ù‚Ù… Ø¨Ú¾Ø± Ú©Ø± Ø³ÛŒØ¯Ú¾Ø§ Save Ø¯Ø¨Ø§ Ø¯ÛŒÚº - ÛØ± Ø§ÙØ¯Ú¾Ø§Ø± Ø§Ù„Ú¯ Ø§Ù†Ø¯Ø±Ø§Ø¬ Ú©Û’ Ø·ÙˆØ± Ù¾Ø± Ù…Ø­ÙÙˆØ¸ ÛÙˆØªØ§ ÛÛ’Û” Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒ Ú©Ú¾Ø§ØªÛ Ø³Û’ Ø¯Ø±Ø¬ Ú©Ø±ÛŒÚºÛ”'
          : 'Add udhar with "Add New Udhaar" above, or just fill the amount and press Save - every entry is stored separately in the ledger. Record payments from the Khata.'),
        h('div', { className: 'form-actions' },
          h('button', { className: 'primary', disabled: busy }, t('saveLabel')),
          h('button', { type: 'button', className: 'secondary', onClick: onClose }, t('cancelLabel')))))),
    document.body);
}

// Lets a product say what one of its units holds and what that unit sells for, so a pack of 12
// biscuits at Rs 240 works while a single one stays at Rs 20, and a box of 6 packs works just as
// well. No rows means the product is sold only in its base unit, which is how every product already
// in the shop is set up and is left untouched.
function UomEditor({ value, baseUnit, onChange }) {
  const rows = Array.isArray(value) ? value : [];
  const setRow = (index, field, next) => onChange(rows.map((row, i) => (i === index ? { ...row, [field]: next } : row)));
  const choices = UNITS.filter(unit => unit.value !== baseUnit);
  const nameOf = unit => {
    const found = UNITS.find(u => u.value === unit);
    return found ? (LANG === 'ur' ? found.urdu : found.en) : unit;
  };
  // The same number needs a different sentence depending on which unit is bigger, so the label spells
  // out the two units instead of a fixed "How many in 1". A box base with a pack row reads
  // "1 box = ? pack"; a piece base with a pack row reads "1 pack = ? pcs".
  const qtyLabel = row => {
    const unit = row.unit || (choices[0] || {}).value;
    if (!unit || String(unit).toLowerCase() === String(baseUnit || '').toLowerCase()) return t('uomQty');
    const bigger = unitIsBigger(unit, baseUnit) ? unit : baseUnit;
    const smaller = bigger === unit ? baseUnit : unit;
    return `1 ${nameOf(bigger)} = ? ${nameOf(smaller)}`;
  };
  return h('div', { className: 'uom-editor' },
    rows.map((row, index) =>
      h('div', { className: 'edit-form-row', key: index },
        h('div', null,
          h('label', null, t('uomUnit')),
          h('select', { value: row.unit || (choices[0] || {}).value, onChange: e => setRow(index, 'unit', e.target.value) },
            choices.map(unit => h('option', { key: unit.value, value: unit.value }, LANG === 'ur' ? unit.urdu : unit.en)))),
        h('div', null,
          h('label', null, qtyLabel(row)),
          h('input', { type: 'number', min: '0', step: 'any', value: row.qty ?? '', placeholder: t('uomQtyPh'), onChange: e => setRow(index, 'qty', e.target.value) })),
        h('div', null,
          h('label', null, t('uomPrice')),
          h('input', { type: 'number', min: '0', step: 'any', value: row.price ?? '', placeholder: t('uomPricePh'), onChange: e => setRow(index, 'price', e.target.value) })),
        h('button', { type: 'button', className: 'secondary small', onClick: () => onChange(rows.filter((_, i) => i !== index)) }, t('removeLabel')))),
    h('div', { className: 'edit-form-row' },
      h('button', { type: 'button', className: 'secondary small', onClick: () => onChange([...rows, { unit: 'pack', qty: '', price: '' }]) }, t('uomAdd')),
      h('small', { className: 'uom-note' }, t('uomNote'))));
}

function ProductEditModal({ product, client, refresh, onClose }) {
  const init = {
    name: product.name || '',
    sku: product.sku || '',
    barcode: product.barcode || '',
    category: product.category || '',
    location: product.location || '',
    cost: product.cost ?? '',
    price: product.price ?? '',
    stock: product.stock ?? '',
    reorderLevel: product.reorderLevel ?? 0,
    unit: product.unit || 'pcs',
    kgPerBoree: product.kgPerBoree ?? '',
    pcsPerCarton: product.pcsPerCarton ?? '',
    uom: Array.isArray(product.uom) ? product.uom : [],
    active: product.active !== false && product.status !== 'inactive'
  };
  const [form, setForm] = useState(init);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setMessage('');
    setBusy(true);
    try {
      await client.put(`/api/products/${product.id}`, {
        name: form.name,
        sku: form.sku,
        barcode: form.barcode,
        category: form.category,
        location: form.location,
        cost: Number(form.cost) || 0,
        price: Number(form.price) || 0,
        stock: Number(form.stock) || 0,
        reorderLevel: Number(form.reorderLevel) || 0,
        unit: form.unit,
        kgPerBoree: Number(form.kgPerBoree) || 0,
        pcsPerCarton: Number(form.pcsPerCarton) || 0,
        uom: form.uom,
        active: form.active,
        status: form.active ? 'active' : 'inactive'
      });
      setMessage(LANG === 'ur' ? 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”' : 'Saved.');
      refresh();
      onClose();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head' },
        h('div', null, h('p', { className: 'eyebrow' }, t('management')), h('h2', null, `${t('editLabel')}: ${product.name}`))),
      message && h('div', { className: 'notice' }, message),
      h('form', { className: 'edit-form', onSubmit: save },
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hProduct')), h('input', { value: form.name, onChange: e => setForm({ ...form, name: e.target.value }), required: true })),
          h('div', null, h('label', null, t('hCategory')), h('input', { value: form.category, onChange: e => setForm({ ...form, category: e.target.value }) })),
          h('div', null, h('label', null, t('hSku')), h('input', { value: form.sku, onChange: e => setForm({ ...form, sku: e.target.value }) }))),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, 'Barcode'), h('input', { value: form.barcode, onChange: e => setForm({ ...form, barcode: e.target.value }) })),
          h('div', null, h('label', null, t('hCost')), h('input', { type: 'number', min: '0', value: form.cost, onChange: e => setForm({ ...form, cost: e.target.value }) })),
          h('div', null, h('label', null, t('hPrice')), h('input', { type: 'number', min: '0', value: form.price, onChange: e => setForm({ ...form, price: e.target.value }) }))),
        h('div', { className: 'section-label' }, LANG === 'ur' ? 'Ø§Ø³Ù¹Ø§Ú© Ø§ÙˆØ± ÛŒÙˆÙ†Ù¹' : 'Stock and Unit'),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hStock')), h('input', { type: 'number', step: 'any', min: '0', value: form.stock, onChange: e => setForm({ ...form, stock: e.target.value }) })),
          h('div', null, h('label', null, t('phLowAlertAt')), h('input', { type: 'number', min: '0', value: form.reorderLevel, onChange: e => setForm({ ...form, reorderLevel: e.target.value }) })),
          h('div', null, h('label', null, `${t('hStock')} ${LANG === 'ur' ? 'Ø§Ú©Ø§Ø¦ÛŒ' : 'Unit'}`), h('select', { value: form.unit, onChange: e => setForm({ ...form, unit: e.target.value }) }, UNITS.map(unit => h('option', { key: unit.value, value: unit.value }, unit.urdu))))),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('locationLabel')), h('input', { value: form.location, onChange: e => setForm({ ...form, location: e.target.value }), placeholder: t('whLocation') }))),
        h('div', { className: 'section-label' }, t('packSpec')),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('kgPerBoreeLabel')), h('input', { type: 'number', min: '0', step: 'any', value: form.kgPerBoree, onChange: e => setForm({ ...form, kgPerBoree: e.target.value }), placeholder: t('kgPerBoreePh') })),
          h('div', null, h('label', null, t('pcsPerCartonLabel')), h('input', { type: 'number', min: '0', step: 'any', value: form.pcsPerCarton, onChange: e => setForm({ ...form, pcsPerCarton: e.target.value }), placeholder: t('pcsPerCartonPh') }))),
        h('div', { className: 'section-label' }, t('uomTitle')),
        h(UomEditor, { value: form.uom, baseUnit: form.unit, onChange: uom => setForm({ ...form, uom }) }),
        h('div', { className: 'edit-form-row' },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 } },
            h('input', { type: 'checkbox', checked: form.active, onChange: e => setForm({ ...form, active: e.target.checked }) }),
            form.active ? t('activeBadge') : t('inactiveBadge'))),
        h('div', { className: 'form-actions' },
          h('button', { className: 'primary', disabled: busy }, t('saveLabel')),
          h('button', { type: 'button', className: 'secondary', onClick: onClose }, t('cancelLabel')))))),
    document.body);
}

function WarehouseEditModal({ item, client, refresh, onClose }) {
  const init = {
    name: item.name || '',
    sku: item.sku || '',
    barcode: item.barcode || '',
    category: item.category || '',
    unit: item.unit || 'pcs',
    stock: item.stock ?? '',
    reorderLevel: item.reorderLevel ?? 0,
    location: item.location || '',
    supplier: item.supplier || '',
    kgPerBoree: item.kgPerBoree ?? '',
    pcsPerCarton: item.pcsPerCarton ?? '',
    active: item.active !== false && item.status !== 'inactive'
  };
  const [form, setForm] = useState(init);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setMessage('');
    setBusy(true);
    try {
      await client.put(`/api/warehouses/${item.id}`, {
        name: form.name,
        sku: form.sku,
        barcode: form.barcode,
        category: form.category,
        unit: form.unit,
        stock: Number(form.stock) || 0,
        reorderLevel: Number(form.reorderLevel) || 0,
        location: form.location,
        supplier: form.supplier,
        kgPerBoree: Number(form.kgPerBoree) || 0,
        pcsPerCarton: Number(form.pcsPerCarton) || 0,
        active: form.active,
        status: form.active ? 'active' : 'inactive'
      });
      setMessage(LANG === 'ur' ? 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”' : 'Saved.');
      await refresh();
      onClose();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head' },
        h('div', null, h('p', { className: 'eyebrow' }, t('whEyebrow')), h('h2', null, `${t('editLabel')}: ${item.name}`))),
      message && h('div', { className: 'notice' }, message),
      h('form', { className: 'edit-form', onSubmit: save },
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hProduct')), h('input', { value: form.name, onChange: e => setForm({ ...form, name: e.target.value }), required: true })),
          h('div', null, h('label', null, t('hCategory')), h('input', { value: form.category, onChange: e => setForm({ ...form, category: e.target.value }) })),
          h('div', null, h('label', null, t('hSku')), h('input', { value: form.sku, onChange: e => setForm({ ...form, sku: e.target.value }) }))),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, 'Barcode'), h('input', { value: form.barcode, onChange: e => setForm({ ...form, barcode: e.target.value }) })),
          h('div', null, h('label', null, t('whLocation')), h('input', { value: form.location, onChange: e => setForm({ ...form, location: e.target.value }) })),
          h('div', null, h('label', null, t('whSupplier')), h('input', { value: form.supplier, onChange: e => setForm({ ...form, supplier: e.target.value }) }))),
        h('div', { className: 'section-label' }, LANG === 'ur' ? 'Ø§Ø³Ù¹Ø§Ú© Ø§ÙˆØ± ÛŒÙˆÙ†Ù¹' : 'Stock and Unit'),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hStock')), h('input', { type: 'number', step: 'any', min: '0', value: form.stock, onChange: e => setForm({ ...form, stock: e.target.value }) })),
          h('div', null, h('label', null, t('phLowAlertAt')), h('input', { type: 'number', min: '0', value: form.reorderLevel, onChange: e => setForm({ ...form, reorderLevel: e.target.value }) })),
          h('div', null, h('label', null, `${t('hStock')} ${LANG === 'ur' ? 'Ø§Ú©Ø§Ø¦ÛŒ' : 'Unit'}`), h('select', { value: form.unit, onChange: e => setForm({ ...form, unit: e.target.value }) }, UNITS.map(unit => h('option', { key: unit.value, value: unit.value }, unit.urdu))))),
        h('div', { className: 'section-label' }, t('packSpec')),
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('kgPerBoreeLabel')), h('input', { type: 'number', min: '0', step: 'any', value: form.kgPerBoree, onChange: e => setForm({ ...form, kgPerBoree: e.target.value }), placeholder: t('kgPerBoreePh') })),
          h('div', null, h('label', null, t('pcsPerCartonLabel')), h('input', { type: 'number', min: '0', step: 'any', value: form.pcsPerCarton, onChange: e => setForm({ ...form, pcsPerCarton: e.target.value }), placeholder: t('pcsPerCartonPh') }))),
        h('div', { className: 'edit-form-row' },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 } },
            h('input', { type: 'checkbox', checked: form.active, onChange: e => setForm({ ...form, active: e.target.checked }) }),
            form.active ? t('activeBadge') : t('inactiveBadge'))),
        h('div', { className: 'form-actions' },
          h('button', { className: 'primary', disabled: busy }, t('saveLabel')),
          h('button', { type: 'button', className: 'secondary', onClick: onClose }, t('cancelLabel')))))),
    document.body);
}

function SupplierEditModal({ supplier, client, refresh, onClose }) {
  const init = {
    name: supplier.name || '',
    phone: supplier.phone || '',
    address: supplier.address || '',
    active: supplier.active !== false && supplier.status !== 'inactive'
  };
  const [form, setForm] = useState(init);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setMessage('');
    setBusy(true);
    try {
      await client.put(`/api/suppliers/${supplier.id}`, {
        name: form.name,
        phone: form.phone,
        address: form.address,
        active: form.active,
        status: form.active ? 'active' : 'inactive'
      });
      setMessage(LANG === 'ur' ? 'Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯ÛŒØ§Û”' : 'Saved.');
      refresh();
      onClose();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return ReactDOM.createPortal(h('div', { className: 'modal', onClick: onClose },
    h('section', { className: 'khata', onClick: e => e.stopPropagation() },
      h('header', { className: 'khata-head' },
        h('div', null, h('p', { className: 'eyebrow' }, t('suppliersEyebrow')), h('h2', null, `${t('editLabel')}: ${supplier.name}`))),
      message && h('div', { className: 'notice' }, message),
      h('form', { className: 'edit-form', onSubmit: save },
        h('div', { className: 'edit-form-row' },
          h('div', null, h('label', null, t('hName')), h('input', { value: form.name, onChange: e => setForm({ ...form, name: e.target.value }), required: true })),
          h('div', null, h('label', null, t('hPhone')), h('input', { value: form.phone, onChange: e => setForm({ ...form, phone: e.target.value }) })),
          h('div', null, h('label', null, t('phAddressOptional')), h('input', { value: form.address, onChange: e => setForm({ ...form, address: e.target.value }) }))),
        h('div', { className: 'edit-form-row' },
          h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 } },
            h('input', { type: 'checkbox', checked: form.active, onChange: e => setForm({ ...form, active: e.target.checked }) }),
            form.active ? t('activeBadge') : t('inactiveBadge'))),
        h('div', { className: 'form-actions' },
          h('button', { className: 'primary', disabled: busy }, t('saveLabel')),
          h('button', { type: 'button', className: 'secondary', onClick: onClose }, t('cancelLabel')))))),
    document.body);
}

function ReturnsPage({ data, client, refresh }) {
  const [search, setSearch] = useState('');
  const [lookup, setLookup] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function findInvoice(event) {
    if (event) event.preventDefault();
    setMessage('');
    setLookup(null);
    setQuantities({});
    try {
      const result = await client.get(`/api/sales/lookup?invoiceNo=${encodeURIComponent(search.trim())}`);
      setLookup(result);
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  function setQty(item, value) {
    const max = Number(item.eligibleQty);
    let qty = Number(value || 0);
    if (qty > max) qty = max;
    if (qty < 0) qty = 0;
    setQuantities(old => ({ ...old, [item.productId || item.name]: qty }));
  }
  async function submitReturn(complete) {
    if (!lookup) return;
    const items = lookup.items
      .filter(item => Number(quantities[item.productId || item.name]) > 0)
      .map(item => ({ productId: item.productId, name: item.name, qty: Number(quantities[item.productId || item.name]) }));
    const label = complete
      ? (LANG === 'ur' ? `Ù¾ÙˆØ±Ø§ Ø¨Ù„ ${lookup.sale.invoiceNo} ÙˆØ§Ù¾Ø³ Ú©Ø±ÛŒÚºØŸ` : `Return the COMPLETE bill ${lookup.sale.invoiceNo}?`)
      : (LANG === 'ur' ? 'ÙˆØ§Ù¾Ø³ÛŒ Ú©ÛŒ ØªØµØ¯ÛŒÙ‚ Ú©Ø±ÛŒÚºØŸ' : 'Confirm return?');
    const detail = complete
      ? (LANG === 'ur' ? 'ØªÙ…Ø§Ù… Ø¨Ø§Ù‚ÛŒ Ù…Ù‚Ø¯Ø§Ø± Ø¯ÙˆØ¨Ø§Ø±Û Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚ¯ÛŒ Ø§ÙˆØ± Ø¨Ù„ Ù…Ú©Ù…Ù„ ÙˆØ§Ù¾Ø³ Ø´Ø¯Û Ù„Ú¯ Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”' : 'All remaining quantities will go back to stock and the invoice will be marked fully returned.')
      : `${LANG === 'ur' ? 'Ø§Ø´ÛŒØ§Ø¡' : 'Products'}: ${items.map(item => `${item.name} x${item.qty}`).join(', ') || (LANG === 'ur' ? 'Ú©ÙˆØ¦ÛŒ Ù…Ù†ØªØ®Ø¨ Ù†ÛÛŒÚº' : 'None selected')}\n${LANG === 'ur' ? 'ÙˆØ§Ù¾Ø³ Ø¢ÛŒØ§ Ù…Ø§Ù„ Ø§Ø³Ù¹Ø§Ú© Ù…ÛŒÚº Ø´Ø§Ù…Ù„ ÛÙˆÚ¯Ø§Û”' : 'Returned stock goes back to inventory.'}`;
    if (!await askConfirm(label, `${detail}\n\n${LANG === 'ur' ? 'ÛŒÛ ÙˆØ§Ù¾Ø³ Ù†ÛÛŒÚº ÛÙˆ Ø³Ú©ØªØ§Û”' : 'This cannot be undone.'}`)) return;
    if (!complete && !items.length) { setMessage(LANG === 'ur' ? 'Ú©Ù… Ø§Ø² Ú©Ù… Ø§ÛŒÚ© Ù¾Ø±ÙˆÚˆÚ©Ù¹ Ú©ÛŒ Ù…Ù‚Ø¯Ø§Ø± Ù…Ù†ØªØ®Ø¨ Ú©Ø±ÛŒÚºÛ”' : 'Select at least one product quantity to return.'); return; }
    setBusy(true);
    setMessage('');
    try {
      const record = await client.post('/api/returns', { saleId: lookup.sale.id, items: complete ? undefined : items, complete, reason });
      setMessage(LANG === 'ur'
        ? `${record.invoiceNo} Ú©ÛŒ ÙˆØ§Ù¾Ø³ Ù…Ø­ÙÙˆØ¸Û” Ø±Ù‚Ù… Ø±ÙˆÙ¾Û’ ${record.total.toLocaleString('en-PK')}`
          + (record.udharAdjustment > 0 ? ` (Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ù… ÛÙˆ Ú©Ø± Ø±ÙˆÙ¾Û’ ${record.udharAdjustment.toLocaleString('en-PK')}` : '')
          + (record.cashRefund > 0 ? `ØŒ Ù†Ù‚Ø¯ ÙˆØ§Ù¾Ø³ÛŒ Ø±ÙˆÙ¾Û’ ${record.cashRefund.toLocaleString('en-PK')})` : record.udharAdjustment > 0 ? ')' : '') + '. Ø§Ø³Ù¹Ø§Ú© Ø§Ù¾ÚˆÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”'
        : `Return saved for ${record.invoiceNo}. Refund Rs ${record.total.toLocaleString('en-PK')}` +
          (record.udharAdjustment > 0 ? ` (Udhar reduced by Rs ${record.udharAdjustment.toLocaleString('en-PK')}` : '') +
          (record.cashRefund > 0 ? `, cash refund Rs ${record.cashRefund.toLocaleString('en-PK')})` : record.udharAdjustment > 0 ? ')' : '') + '. Stock updated.');
      const result = await client.get(`/api/sales/lookup?saleId=${encodeURIComponent(lookup.sale.id)}`);
      setLookup(result);
      setQuantities({});
      setReason('');
      await refresh();
    } catch (err) {
      if (isNetworkFailure(err)) {
        // Held on the device until the network is back; stock and udhar move only when the server
        // applies it, and the clientId stops it being applied twice.
        queueAction('return', { saleId: lookup.sale.id, items: complete ? undefined : items, complete, reason });
        setQuantities({});
        setReason('');
        setMessage(offlineSavedMessage(0, 'return'));
      } else {
        setMessage(friendlyError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  const sale = lookup && lookup.sale;
  const canVoid = data.user.role === 'Admin' || data.user.role === 'Manager';
  async function voidBill() {
    if (!sale) return;
    if (!await askConfirm(t('voidBillConfirm'), t('voidBillDetail'))) return;
    setBusy(true);
    setMessage('');
    try {
      await client.post(`/api/sales/${sale.id}/void`, {});
      setMessage(t('voidBillSuccess'));
      const result = await client.get(`/api/sales/lookup?saleId=${encodeURIComponent(sale.id)}`);
      setLookup(result);
      await refresh();
    } catch (err) {
      setMessage(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('saleReturnsEyebrow')), h('h1', null, t('nav_returns')), h('p', { className: 'subtitle' }, t('returnsSubtitle')))),
    message && h('div', { className: 'notice' }, message),
    h('form', { className: 'return-search inline-form', onSubmit: findInvoice },
      h('input', { placeholder: t('enterBillId'), value: search, onChange: e => setSearch(e.target.value), required: true }),
      h('button', { className: 'primary' }, t('findInvoice'))),
    !lookup && !message && h('p', { className: 'empty-copy' }, t('noInvoiceLoaded')),
    lookup && sale.voided && h('div', { className: 'notice danger' }, t('voidedBlocked')),
    lookup && !sale.voided && h('article', { className: 'panel' },
      h('div', { className: 'panel-head' },
        h('div', null,
          h('h2', null, `${t('invoiceWord')} ${sale.invoiceNo}`),
          h('p', null, `${new Date(sale.createdAt).toLocaleString()} - ${t('cashierLabel')} ${sale.createdByName || '-'}`),
          h('p', null, `${t('customerLabel')} ${lookup.customer ? `${lookup.customer.name} (${lookup.customer.phone || (LANG === 'ur' ? 'ÙÙˆÙ† Ù†ÛÛŒÚº' : 'no phone')})` : t('walkIn')} - ${t('paymentLabel')} ${sale.paymentType}`),
          h('p', null, `${t('thTotal')} ${money(sale.total)} - ${t('paidLabel')} ${money(sale.paidAmount)}${sale.dueAmount > 0 ? ` - ${t('udharDueLabel')} ${money(sale.dueAmount)}` : ''}${sale.returnStatus !== 'none' ? ` - ${t('returnStatusLabel')} ${sale.returnStatus}` : ''}`))),
      h('div', { className: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, [t('hProduct'), t('hPurchased'), t('hAlreadyReturned'), t('hCanStillReturn'), t('hReturnNow')].map((label, index) => h('th', { key: index }, label)))),
        h('tbody', null, lookup.items.map(item => h('tr', { key: item.productId || item.name },
          h('td', null, h('strong', null, item.name)),
          h('td', null, `${item.qty} ${unitLabel(item.unit)}`),
          h('td', null, String(item.returnedQty)),
          h('td', null, h('strong', null, String(item.eligibleQty))),
          h('td', null, item.eligibleQty > 0
            ? h('input', { className: 'qty-input', type: 'number', min: '0', max: item.eligibleQty, step: isWeightUnit(item.unit) ? '0.25' : '1', value: quantities[item.productId || item.name] ?? '', onChange: e => setQty(item, e.target.value) })
            : h(Badge, { tone: 'neutral' }, t('fullyReturned')))))))),
      h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginTop: '12px' } },
        h('input', { placeholder: t('reasonOptional'), value: reason, onChange: e => setReason(e.target.value), style: { maxWidth: '260px' } }),
        h('button', { className: 'secondary', disabled: busy, onClick: () => printBillImage(lookupResultToBill(lookup), data.settings, lookup.customer, setMessage) }, LANG === 'ur' ? 'Ø¨Ù„ Ø¯ÛŒÚ©Ú¾ÛŒÚº' : 'View bill'),
        h('button', { className: 'secondary', disabled: busy, onClick: () => submitReturn(false) }, t('returnSelected')),
        h('button', { className: 'danger-btn', disabled: busy || lookup.items.every(item => item.eligibleQty <= 0), onClick: () => submitReturn(true) }, t('returnComplete')),
        canVoid && h('button', { className: 'danger-btn', disabled: busy, onClick: voidBill }, t('voidBill')))),
    lookup && lookup.previousReturns.length > 0 && h('article', { className: 'panel' },
      h('h2', null, t('previousReturns')),
      lookup.previousReturns.map(record => h('div', { className: 'stock-row', key: record.id },
        h('div', null,
          h('strong', null, record.items.map(item => `${item.name} x${item.qty}`).join(', ')),
          h('small', null, `${new Date(record.createdAt).toLocaleString()} - ${record.createdByName || '-'} - ${record.reason}`)),
        h('b', { className: 'amount-paid' }, `- ${money(record.total)}`)))));
}

function UsersAdmin({ client }) {
  const [users, setUsers] = useState(null);
  const [logs, setLogs] = useState([]);
  const [form, setForm] = useState({ name: '', email: '', phone: '', role: 'Cashier', password: '' });
  const [message, setMessage] = useState('');
  async function load() {
    try { setUsers(await client.get('/api/users')); } catch (err) { setMessage(friendlyError(err)); }
    try { setLogs(await client.get('/api/audit-logs')); } catch (_) {}
  }
  useEffect(() => { load(); }, [client]);
  async function addUser(event) {
    event.preventDefault();
    setMessage('');
    try {
      await client.post('/api/users', form);
      setForm({ name: '', email: '', phone: '', role: 'Cashier', password: '' });
      setMessage(LANG === 'ur' ? 'ÛŒÙˆØ²Ø± Ø¨Ù† Ú¯ÛŒØ§Û”' : 'User created.');
      await load();
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  async function toggleActive(user) {
    if (!await askConfirm(LANG === 'ur' ? `${user.name} Ú©Ø§ Ø§Ú©Ø§Ø¤Ù†Ù¹ ${user.active ? 'Ø¨Ù†Ø¯' : 'Ú†Ø§Ù„Ùˆ'} Ú©Ø±ÛŒÚºØŸ` : `${user.active ? 'Deactivate' : 'Activate'} account?`, LANG === 'ur' ? `${user.name}` : `${user.name} (${user.email})`)) return;
    try { await client.put(`/api/users/${user.id}`, { active: !user.active }); await load(); }
    catch (err) { setMessage(friendlyError(err)); }
  }
  async function changeRole(user) {
    const role = window.prompt(LANG === 'ur' ? `${user.name} Ú©Ø§ Ù†ÛŒØ§ Ø¹ÛØ¯Û (Admin, Manager ÛŒØ§ Cashier):` : `New role for ${user.name} (Admin, Manager or Cashier):`, user.role);
    if (!role || role === user.role) return;
    try { await client.put(`/api/users/${user.id}`, { role }); await load(); }
    catch (err) { setMessage(friendlyError(err)); }
  }
  async function resetPassword(user) {
    const password = window.prompt(LANG === 'ur' ? `${user.name} Ú©Ø§ Ù†ÛŒØ§ Ù¾Ø§Ø³ ÙˆØ±Úˆ (Ú©Ù… Ø§Ø² Ú©Ù… 8 Ø­Ø±ÙˆÙ+Ø§Ø¹Ø¯Ø§Ø¯):` : `New password for ${user.name} (min 8 chars, letters + numbers):`);
    if (!password) return;
    try { await client.put(`/api/users/${user.id}`, { password }); setMessage(LANG === 'ur' ? `${user.name} Ú©Ø§ Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø¨Ø¯Ù„ Ú¯ÛŒØ§Û”` : `Password reset for ${user.name}.`); }
    catch (err) { setMessage(friendlyError(err)); }
  }
  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('administration')), h('h1', null, t('usersRolesAudit')), h('p', { className: 'subtitle' }, t('onlyAdminManages')))),
    message && h('div', { className: 'notice' }, message),
    users !== null && h('article', { className: 'panel' },
      h('h2', null, t('userAccounts')),
      h('div', { className: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, [t('hName'), t('hEmail'), t('hPhone'), t('hRole'), t('thStatus'), t('hActions')].map((label, index) => h('th', { key: index }, label)))),
        h('tbody', null, users.map(user => h('tr', { key: user.id },
          h('td', null, h('strong', null, user.name)),
          h('td', null, user.email),
          h('td', null, user.phone),
          h('td', null, h('button', { className: 'secondary khata-btn', onClick: () => changeRole(user) }, user.role + ' ' + t('changeSuffix'))),
          h('td', null, user.active ? h(Badge, { tone: 'success' }, t('activeBadge')) : h(Badge, { tone: 'danger' }, t('inactiveBadge'))),
          h('td', null,
            h('button', { className: 'secondary khata-btn', onClick: () => toggleActive(user) }, user.active ? t('disable') : t('enable')),
            ' ', h('button', { className: 'secondary khata-btn', onClick: () => resetPassword(user) }, t('resetPassword'))))))))),
    h('form', { className: 'inline-form user-form', onSubmit: addUser },
      h('input', { placeholder: t('phFullName'), value: form.name, onChange: e => setForm({ ...form, name: e.target.value }), required: true }),
      h('input', { type: 'email', placeholder: t('phEmailLogin'), value: form.email, onChange: e => setForm({ ...form, email: e.target.value }), required: true }),
      h('input', { placeholder: t('phPhoneLogin'), value: form.phone, onChange: e => setForm({ ...form, phone: e.target.value }), required: true }),
      h('select', { value: form.role, onChange: e => setForm({ ...form, role: e.target.value }) }, ['Admin', 'Manager', 'Cashier'].map(role => h('option', { key: role, value: role }, role))),
      h('input', { type: 'password', placeholder: t('phPasswordMin8'), value: form.password, onChange: e => setForm({ ...form, password: e.target.value }), required: true }),
      h('button', { className: 'primary' }, t('addUser'))),
    h('article', { className: 'panel data-panel' },
      h('div', { className: 'table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null, [t('hTime'), t('hUser'), t('hAction'), t('hEntity'), t('hDetails')].map((label, index) => h('th', { key: index }, label)))),
          h('tbody', null, logs.map(log => h('tr', { key: log.id },
            h('td', null, new Date(log.at).toLocaleString()),
            h('td', null, log.actorName),
            h('td', null, log.action),
            h('td', null, log.entity),
            h('td', null, JSON.stringify(log.details || {})))))))));
}

function Purchases({ data, client, refresh }) {
  const [item, setItem] = useState({ supplierId: data.suppliers[0]?.id, productId: data.products[0]?.id, qty: 1, cost: '' });
  const [supp, setSupp] = useState({ name: '', phone: '', address: '' });
  const [editSupplier, setEditSupplier] = useState(null);
  const [message, setMessage] = useState('');
  const [suppMessage, setSuppMessage] = useState('');
  async function submit(event) {
    event.preventDefault();
    try {
      await client.post('/api/purchases', { supplierId: item.supplierId, items: [{ productId: item.productId, qty: Number(item.qty), cost: Number(item.cost) }] });
      refresh();
      setMessage(t('purchaseDone'));
    } catch (err) {
      setMessage(err.message);
    }
  }
  async function addSupplier(event) {
    event.preventDefault();
    setSuppMessage('');
    try {
      await client.post('/api/suppliers', supp);
      setSupp({ name: '', phone: '', address: '' });
      refresh();
      setSuppMessage(LANG === 'ur' ? 'Ø³Ù¾Ù„Ø§Ø¦Ø± Ø´Ø§Ù…Ù„ ÛÙˆ Ú¯ÛŒØ§Û”' : 'Supplier added.');
    } catch (err) {
      setSuppMessage(friendlyError(err));
    }
  }
  async function confirmDeleteSupplier(row) {
    const ok = await askConfirm(LANG === 'ur'
      ? `"${row.name}" Ø³Ù¾Ù„Ø§Ø¦Ø± ÚˆÛŒÙ„ÛŒÙ¹ Ú©Ø±ÛŒÚºØŸ`
      : `Delete supplier "${row.name}"?`,
      LANG === 'ur' ? 'Ø§Ø³ Ú©ÛŒ Ø®Ø±ÛŒØ¯Ø§Ø±ÛŒ Ú©ÛŒ ØªØ§Ø±ÛŒØ® Ù†Û ÛÙˆÙ†Û’ Ù¾Ø± Ø­Ø°Ù ÛÙˆ Ú¯Ø§Û”' : 'Deletes only if it has no purchase history.');
    if (!ok) return;
    setSuppMessage('');
    try {
      await client.del(`/api/suppliers/${row.id}`);
      refresh();
      setSuppMessage(LANG === 'ur' ? `"${row.name}" ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆ Ú¯ÛŒØ§Û”` : `"${row.name}" deleted.`);
    } catch (err) {
      setSuppMessage(friendlyError(err));
    }
  }
  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('suppliersEyebrow')), h('h1', null, t('nav_purchases'))), h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/reports/export.csv', 'sales-report.csv') }, 'Export CSV')),
    message && h('div', { className: 'notice' }, message),
    h('form', { className: 'inline-form', onSubmit: submit },
      h('select', { value: item.supplierId, onChange: e => setItem({ ...item, supplierId: e.target.value }) }, data.suppliers.map(s => h('option', { value: s.id, key: s.id }, s.name))),
      h('select', { value: item.productId, onChange: e => setItem({ ...item, productId: e.target.value }) }, data.products.map(p => h('option', { value: p.id, key: p.id }, p.name))),
      h('input', { type: 'number', min: '0.01', step: 'any', value: item.qty, onChange: e => setItem({ ...item, qty: e.target.value }) }),
      h('input', { type: 'number', min: '1', placeholder: t('phCostPerUnit'), value: item.cost, onChange: e => setItem({ ...item, cost: e.target.value }) }),
      h('button', { className: 'primary' }, t('receiveStock'))),
    h('article', { className: 'panel data-panel', style: { marginTop: '18px' } },
      h('h2', null, t('suppliersEyebrow')),
      suppMessage && h('div', { className: 'notice' }, suppMessage),
      h('form', { className: 'inline-form', onSubmit: addSupplier },
        h('input', { key: 'name', placeholder: t('phName'), value: supp.name || '', onChange: e => setSupp({ ...supp, name: e.target.value }), required: true }),
        h('input', { key: 'phone', placeholder: t('hPhone'), value: supp.phone || '', onChange: e => setSupp({ ...supp, phone: e.target.value }) }),
        h('input', { key: 'address', placeholder: t('phAddressOptional'), value: supp.address || '', onChange: e => setSupp({ ...supp, address: e.target.value }) }),
        h('button', { key: 'save', className: 'primary' }, t('addSupplier'))),
      h('div', { className: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, [t('hName'), t('hPhone'), t('phAddressOptional'), t('thStatus'), t('hActions')].map((label, i) => h('th', { key: i }, label)))),
        h('tbody', null, (data.suppliers || []).map(row => h('tr', { key: row.id },
          h('td', null, h('strong', null, row.name)),
          h('td', null, row.phone || ''),
          h('td', null, row.address || ''),
          h('td', null, row.active === false || row.status === 'inactive' ? h(Badge, { tone: 'neutral' }, t('inactiveBadge')) : h(Badge, { tone: 'success' }, t('activeBadge'))),
          h('td', null,
            h('button', { className: 'secondary small', onClick: () => setEditSupplier(row) }, t('editLabel')),
            h('button', { className: 'secondary danger-btn small', onClick: () => confirmDeleteSupplier(row) }, t('delete'))))))))),
    editSupplier && h(SupplierEditModal, { supplier: editSupplier, client, refresh, onClose: () => setEditSupplier(null) }));
}

function Reports({ data, client, refresh }) {
  // The day, month and year totals are worked out on the server, so they have to be re-pulled when the
  // page is opened or they stay stuck on whatever the last full load happened to show.
  useEffect(() => {
    if (refresh) refresh();
  }, []);
  return h('div', { className: 'page' }, h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('pnlEyebrow')), h('h1', null, t('nav_reports'))), h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/reports/export.csv', 'sales-report.csv') }, 'Export CSV')),
    h('section', { className: 'metrics' }, ['day', 'month', 'year'].map(period => {
      const report = data.reports[period] || {};
      const periodLabel = LANG === 'ur' ? { day: 'Ø±ÙˆØ²Ø§Ù†Û', month: 'Ù…Ø§ÛØ§Ù†Û', year: 'Ø³Ø§Ù„Ø§Ù†Û' }[period] : period;
      return h(Metric, { key: period, title: `${periodLabel} ${t('netSalesToday').replace(/^Ø¢Ø¬ Ú©ÛŒ /, '')}`, value: money(report.netSales), note: `${t('profitNote')} ${money(report.grossProfit)} - ${t('refundsNote')} ${money(report.refunds)}` });
    })),
    h('article', { className: 'panel' }, h('h2', null, t('reportDefinitions')), h('p', { className: 'subtitle' }, t('reportDefinitionsNote'))));
}

function AuditLogs({ client }) {
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => { client.get('/api/audit-logs').then(setLogs).catch(err => setError(friendlyError(err))); }, [client]);
  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, 'SECURITY'), h('h1', null, 'Users and Audit Logs')), h('button', { className: 'secondary', onClick: () => client.exportCsv('/api/reports/export.csv', 'sales-report.csv') }, 'Export CSV')),
    error && h('div', { className: 'notice danger' }, error),
    h('article', { className: 'panel data-panel' },
      h('div', { className: 'table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null, ['Time', 'User', 'Action', 'Entity', 'Details'].map(label => h('th', { key: label }, label)))),
          h('tbody', null, logs.map(log => h('tr', { key: log.id },
            h('td', null, new Date(log.at).toLocaleString()),
            h('td', null, log.actorName),
            h('td', null, log.action),
            h('td', null, log.entity),
            h('td', null, JSON.stringify(log.details || {})))))))));
}

function Settings({ data, client }) {
  const [backups, setBackups] = useState([]);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [message, setMessage] = useState('');
  const [printerCfg, setPrinterCfg] = useState(() => loadJson(printerConfigKey, { autoPrint: false, paperSize: '80' }));
  async function loadBackups() {
    try { setBackups(await client.get('/api/backups')); } catch (err) { setMessage(friendlyError(err)); }
  }
  async function createBackup() {
    try {
      await client.post('/api/backups', {});
      setMessage(LANG === 'ur' ? 'Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ù† Ú¯ÛŒØ§Û”' : 'Backup created. POS does not provide deletion.');
      await loadBackups();
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  async function restoreBackup(file) {
    const confirmed = await askConfirm(LANG === 'ur' ? `Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ø­Ø§Ù„ Ú©Ø±ÛŒÚºØŸ` : `Restore backup?`, LANG === 'ur' ? `Ø¨ÛŒÚ© Ø§Ù¾ ${file} Ø¨Ø­Ø§Ù„ Ú©Ø±ÛŒÚºØŸ Ù¾ÛÙ„Û’ Ø­ÙØ§Ø¸ØªÛŒ Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ù† Ø¬Ø§Ø¦Û’ Ú¯Ø§Û”` : `Restore backup ${file}? A safety backup will be created first.`);
    if (!confirmed) return;
    try {
      await client.post(`/api/backups/${encodeURIComponent(file)}/restore`, {});
      setMessage(LANG === 'ur' ? 'Ø¨ÛŒÚ© Ø§Ù¾ Ø¨Ø­Ø§Ù„Û” ÚˆÛŒÙ¹Ø§ Ø±ÛŒÙØ±ÛŒØ´ ÛÙˆ Ø±ÛØ§ ÛÛ’Û”' : 'Backup restored. Refreshing POS data now.');
      window.location.reload();
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  async function changePassword(event) {
    event.preventDefault();
    setMessage('');
    try {
      await client.post('/api/auth/password', passwordForm);
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setMessage(LANG === 'ur' ? 'Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø¨Ø¯Ù„ Ú¯ÛŒØ§Û” Ø§Ú¯Ù„ÛŒ Ø¨Ø§Ø± Ù†ÛŒØ§ Ù¾Ø§Ø³ ÙˆØ±Úˆ Ø§Ø³ØªØ¹Ù…Ø§Ù„ Ú©Ø±ÛŒÚºÛ”' : 'Password changed. Use the new password next time you sign in.');
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  function savePrinterSetting(key, value) {
    const next = { ...printerCfg, [key]: value };
    setPrinterCfg(next);
    saveJson(printerConfigKey, next);
    setMessage(LANG === 'ur' ? 'Ø³ÛŒÙ¹Ù†Ú¯Ø² Ù…Ø­ÙÙˆØ¸ ÛÙˆ Ú¯Ø¦ÛŒÚºÛ”' : 'Printer settings saved.');
  }
  async function resetShop() {
    if (!await askConfirm(LANG === 'ur' ? 'Ù†ÛŒØ§ Ø¢ØºØ§Ø²ØŸ' : 'START FRESH?',
      LANG === 'ur'
      ? 'Ø§Ø³ Ø³Û’ ØªÙ…Ø§Ù… Ø³ÛŒÙ„Ø²ØŒ Ø§ÙØ¯Ú¾Ø§Ø± Ú©Ú¾Ø§ØªÛØŒ Ø§Ø¯Ø§Ø¦ÛŒÚ¯ÛŒØ§Úº Ø§ÙˆØ± Ú¯Ø§ÛÚ© Ø±ÛŒÚ©Ø§Ø±Úˆ Ù…Ø³ØªÙ‚Ù„ ÚˆÛŒÙ„ÛŒÙ¹ ÛÙˆÚº Ú¯Û’Û” Ø¬Ø§Ø±ÛŒ Ø±Ú©Ú¾ÛŒÚºØŸ'
      : 'This permanently deletes ALL sales, udhar khata, payments and customer records. Continue?')) return;
    const clearProducts = await askConfirm(LANG === 'ur' ? 'Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ Ø¨Ú¾ÛŒØŸ' : 'Also delete products?',
      LANG === 'ur'
      ? 'OK = Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ Ø¨Ú¾ÛŒ ÚˆÛŒÙ„ÛŒÙ¹ØŒ Cancel = Ù¾Ø±ÙˆÚˆÚ©Ù¹Ø³ Ø±ÛÙ†Û’ Ø¯ÛŒÚº'
      : 'OK = delete all products too, Cancel = keep products');
    try {
      const result = await client.post('/api/reset', { clearProducts });
      setMessage(result.warning || (LANG === 'ur' ? 'ÚˆÛŒÙ¹Ø§ ØµØ§ÙÛ” Ù†ÛŒØ§ Ø¢ØºØ§Ø² ØªÛŒØ§Ø± - Ø±ÛŒ Ù„ÙˆÚˆ ÛÙˆ Ø±ÛØ§ ÛÛ’...' : 'Shop data cleared. Fresh start ready - reloading...'));
      setTimeout(() => window.location.reload(), 1500);
    } catch (err) {
      setMessage(friendlyError(err));
    }
  }
  useEffect(() => { loadBackups(); }, [client]);
  return h('div', { className: 'page' },
    h('div', { className: 'page-title' }, h('div', null, h('p', { className: 'eyebrow' }, t('storeSettings')), h('h1', null, data.settings.storeName), h('p', { className: 'subtitle' }, data.settings.address || '')), h('button', { className: 'primary', onClick: createBackup }, t('createBackup'))),
    message && h('div', { className: 'notice' }, message),
    h('section', { className: 'settings-grid' },
      h('article', { className: 'panel' },
        h('h2', null, t('printerSettings')),
        h('div', { className: 'printer-settings' },
          h('label', { className: 'toggle-row' },
            h('input', { type: 'checkbox', checked: printerCfg.autoPrint, onChange: e => savePrinterSetting('autoPrint', e.target.checked) }),
            h('span', null, h('strong', null, t('autoPrint')), h('small', null, t('autoPrintNote')))),
          h('div', { className: 'setting-row' },
            h('strong', null, t('paperSize')),
            h('select', { value: printerCfg.paperSize, onChange: e => savePrinterSetting('paperSize', e.target.value) },
              h('option', { value: '58' }, t('paper58')),
              h('option', { value: '80' }, t('paper80')),
              h('option', { value: 'a4' }, t('paperA4')))),
          h('div', { className: 'setting-row' },
            h('div', null,
              h('strong', null, t('scanMode')),
              h('small', null, t('scanModeNote'))),
            h('div', { className: 'scan-info' },
              h(Badge, { tone: 'success' }, t('scanModeAlways')),
              h('small', null, 'F3 = ' + (LANG === 'ur' ? 'Ø§Ø³Ú©ÛŒÙ†Ø± ÙÙˆÚ©Ø³' : 'Focus scanner input'), ' | F2 = ' + (LANG === 'ur' ? 'Ú†Ø§Ø±Ø¬' : 'Charge'), ' | F4 = ' + (LANG === 'ur' ? 'Ù¾Ø±Ù†Ù¹' : 'Print')))))),
      h('article', { className: 'panel' },
        h('h2', null, t('changePasswordHeading')),
        h('form', { className: 'password-form', onSubmit: changePassword },
          h('label', null, t('currentPassword')),
          h('input', { type: 'password', value: passwordForm.currentPassword, autoComplete: 'current-password', onChange: event => setPasswordForm({ ...passwordForm, currentPassword: event.target.value }), required: true }),
          h('label', null, t('newPassword')),
          h('input', { type: 'password', minLength: 8, value: passwordForm.newPassword, autoComplete: 'new-password', onChange: event => setPasswordForm({ ...passwordForm, newPassword: event.target.value }), required: true }),
          h('label', null, t('confirmNewPassword')),
          h('input', { type: 'password', minLength: 8, value: passwordForm.confirmPassword, autoComplete: 'new-password', onChange: event => setPasswordForm({ ...passwordForm, confirmPassword: event.target.value }), required: true }),
          h('button', { className: 'primary', type: 'submit' }, t('updatePassword')))),
      h('article', { className: 'panel' },
        h('h2', null, t('backupsHeading')),
        h('p', { className: 'subtitle' }, t('backupsNote')),
        backups.map(backup => h('div', { className: 'stock-row', key: backup.file }, h('strong', null, backup.file), h('button', { className: 'secondary', onClick: () => restoreBackup(backup.file) }, t('restore'))))),
      h('article', { className: 'panel' },
        h('h2', null, t('startFresh')),
        h('p', { className: 'subtitle' }, t('startFreshNote')),
        h('button', { className: 'danger-btn', onClick: resetShop }, t('resetShopData')))));
}

function App() {
  const [session, setSession] = useState(() => loadJson(stateKey, null));
  const [data, setData] = useState(() => {
    if (!session?.token || !session.user) return null;
    const cached = loadJson(bootstrapCacheKey, null);
    if (!cached || !cached.user || !Array.isArray(cached.products)) return null;
    return cached.user.id === session.user.id ? cached : null;
  });
  const [page, setPage] = useState('dashboard');
  const [navOpen, setNavOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [error, setError] = useState('');
  const [dataWarning, setDataWarning] = useState('');
  const [syncNotice, setSyncNotice] = useState('');
  const pendingActions = useQueuedActionCount();
  const [cloudSync, setCloudSync] = useState(null);
  const [storageNotice, setStorageNotice] = useState('');
  const [langTick, bumpLang] = useState(0);
  const client = useMemo(() => apiClient(session?.token, setOnline), [session?.token]);

  useEffect(() => {
    if (!session?.token) return undefined;
    let stopped = false;
    async function poll() {
      try {
        const status = await client.get('/api/sync-status');
        if (!stopped) {
          setCloudSync(status);
          setStorageNotice(status.mode === 'cloud' && !status.cloudConfigured
            ? 'DEMO STORAGE: this website has no cloud database connected yet, so data resets periodically and does not sync with the shop laptop. Connect Supabase to enable live data.'
            : '');
        }
      } catch (_) {}
    }
    poll();
    const timer = setInterval(poll, 20000);
    return () => { stopped = true; clearInterval(timer); };
  }, [client]);

  async function refresh() {
    if (!session?.token) return;
    try {
      setError('');
      const payload = await client.get('/api/bootstrap');
      const cached = loadJson(bootstrapCacheKey, null);
      if (cached && cached.meta && payload.meta && cached.meta.createdAt !== payload.meta.createdAt && (cached.sales?.length || 0) > 0 && payload.sales.length === 0) {
        setDataWarning('Store data on the server was reset (storage loss detected). Restore the newest backup from Settings and Backups.');
      } else {
        setDataWarning('');
      }
      setData(payload);
      saveJson(bootstrapCacheKey, payload);
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CACHE_BOOTSTRAP', payload: payload });
      }
    } catch (err) {
      if (String(err.message || '').includes('401') || String(err.message || '').includes('Authentication')) {
        if (session.token !== 'offline-token') {
          localStorage.removeItem(stateKey);
          setSession(null);
          return;
        }
      }
      var cached = loadJson(bootstrapCacheKey, null);
      if (cached) {
        setData(cached);
        setOnline(false);
        setError(t('offlineCached'));
      } else {
        setOnline(false);
        setError(t('offlineNoCache'));
      }
    }
  }

  // Fold a just-saved bill into the data already on screen: the invoice goes onto the sale list,
  // the customer's balance and udhar totals move, and the billed stock comes off the shelves. The
  // server has already stored all of it, so nothing is invented here - this only spares the cashier
  // a second full reload before starting the next bill.
  function applySale(sale) {
    setData(current => {
      if (!current) return current;
      const items = sale.items || [];
      const billedByProduct = {};
      for (const item of items) {
        if (!item.productId) continue;
        // Stock is stored in the product's own unit, so decrement by the converted base quantity
        // the server already worked out - not by the number the cashier typed.
        const baseQty = Number(item.baseQty !== undefined ? item.baseQty : item.qty) || 0;
        billedByProduct[item.productId] = (billedByProduct[item.productId] || 0) + baseQty;
      }
      const products = (current.products || []).map(product => {
        const taken = billedByProduct[product.id];
        return taken ? { ...product, stock: round3(Number(product.stock || 0) - taken) } : product;
      });
      // The server sends the customer's already-recalculated row with the sale, so the balance, udhar
      // totals and last-payment date on screen are the server's own numbers.
      const customers = sale.customer
        ? (current.customers || []).map(customer => (customer.id === sale.customerId ? sale.customer : customer))
        : current.customers;
      return {
        ...current,
        products,
        customers,
        sales: [sale, ...(current.sales || [])].slice(0, 50)
      };
    });
  }

  // A customer typed into the POS search is dropped straight into the list already on screen, so the POS
  // can select them and fill their khata at once instead of leaving an empty panel until the next full
  // reload brings them back. If the row is somehow already there, the server's copy wins.
  function applyCustomer(customer) {
    if (!customer || !customer.id) return;
    setData(current => {
      if (!current) return current;
      const rows = current.customers || [];
      const exists = rows.some(row => row.id === customer.id);
      const customers = exists
        ? rows.map(row => (row.id === customer.id ? { ...row, ...customer } : row))
        : [customer, ...rows];
      return { ...current, customers };
    });
  }

  useEffect(() => { refresh(); }, [session?.token]);
  useEffect(() => {
    const onOnline = () => { setOnline(true); refresh(); };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, [session?.token]);

  // Anything recorded while offline (udhaar payment, new udhaar, return) is sent as soon as the
  // network is back, from any page, and re-checked on a timer in case the browser misses the event.
  useEffect(() => {
    if (!session?.token || session.token === 'offline-token') return;
    let stopped = false;
    async function flush() {
      if (stopped) return;
      const done = await flushActionQueue(client);
      if (stopped) return;
      if (done.synced > 0) {
        setSyncNotice(LANG === 'ur' ? `${done.synced} Ø¢Ù Ù„Ø§Ø¦Ù† Ø§Ù†Ø¯Ø±Ø§Ø¬ Ø³Ù†Ú© ÛÙˆ Ú¯ÛŒØ§Û”` : `${done.synced} offline entr${done.synced === 1 ? 'y' : 'ies'} synced.`);
        refresh();
      }
      if (done.errors.length) setSyncNotice(friendlyErrorQueued(0, done.errors));
    }
    flush();
    const timer = setInterval(flush, 15000);
    const onBack = () => flush();
    window.addEventListener('online', onBack);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener('online', onBack); };
  }, [client, session?.token]);

  if (!session) return h(Login, { onLogin: setSession, langTick, bumpLang });
  if (!data) return h('main', { className: 'loading' }, error || t('loadingData'));
  const role = data.user.role;
  // The dashboard label is separate from the account's login name: the shop wants "Akmal" on the
  // admin dashboard and "Aryan" on the other. Fall back to the account name when no label is set.
  const shownName = data.user.displayName || data.user.name;
  const visiblePages = pages.filter(([id]) => canSee(data.user, id));
  const activePage = visiblePages.some(([id]) => id === page) ? page : (visiblePages[0] || ['dashboard'])[0];
  return h('main', { className: 'app-shell', dir: LANG === 'ur' ? 'rtl' : 'ltr' },
    h('aside', { className: 'sidebar' + (navOpen ? ' open' : '') }, h('div', { className: 'brand' }, h('img', { className: 'brand-logo', src: 'logo.png?v=27', alt: '' }), h('div', null, h('strong', null, 'Faislabadi'), h('small', null, 'GENERAL STORE'))), h('nav', null, visiblePages.map(([id]) => h('button', { key: id, className: activePage === id ? 'nav-item active' : 'nav-item', onClick: () => { setPage(id); setNavOpen(false); } }, h('span', null, t('nav_' + id)))), h(LangToggle, { tick: bumpLang })), h('div', { className: 'sidebar-footer' }, h('div', { className: 'avatar' }, shownName.split(' ').map(part => part[0]).join('').slice(0, 2)), h('div', null, h('strong', null, shownName), h('small', null, role)), h('button', { className: 'more', onClick: () => { try { client.post('/api/auth/logout', {}).catch(() => {}); } catch (_) {} localStorage.removeItem(stateKey); setSession(null); } }, t('logout')))),
    h('section', { className: 'main-area' }, h('header', { className: 'topbar' }, activePage === 'pos' && h('button', { className: 'menu-btn', 'aria-label': LANG === 'ur' ? 'Ù…ÛŒÙ†Ùˆ Ú©Ú¾ÙˆÙ„ÛŒÚº' : 'Open menu', onClick: () => setNavOpen(!navOpen) }, h('span', { className: 'menu-btn-icon' }, 'â˜°')), h('div', { className: 'crumb' }, 'Faislabadi General Store / ', h('strong', null, t('nav_' + activePage))), h('div', { className: 'top-actions' },
      cloudSync && cloudSync.enabled && h('span', { className: cloudSync.lastError ? 'sync-status offline' : 'sync-status', title: cloudSync.lastSuccessAt ? `${t('cloudSyncedAt')} ${new Date(cloudSync.lastSuccessAt).toLocaleTimeString()}` : t('waitingFirstSync') }, cloudSync.lastError ? t('cloudPending') : (cloudSync.lastSuccessAt ? t('cloudSynced') : t('cloudConnecting'))),
      h('span', { className: online ? 'sync-status' : 'sync-status offline' }, online ? t('online') : t('offline')), pendingActions > 0 && h('span', { className: 'sync-status offline', title: LANG === 'ur' ? 'Ø§Ù†ØªØ±Ù†Øª Ø¢Ù†Û’ Ù¾Ø± ÛŒÛ Ø®ÙˆØ¯Ú©Ø§Ø± Ø·ÙˆØ± Ù¾Ø± Ø³Ù†Ú© ÛÙˆÚº Ú¯Û’' : 'These will sync automatically when the internet returns' }, LANG === 'ur' ? `${pendingActions} Ø³Ù†Ú© Ø¨Ø§Ù‚ÛŒ` : `${pendingActions} waiting to sync`), h('button', { className: 'secondary', onClick: refresh }, t('refresh')), h(LangToggle, { tick: bumpLang }))), dataWarning && h('div', { className: 'notice danger', style: { margin: '12px 20px 0' } }, dataWarning), syncNotice && h('div', { className: 'notice warning', style: { margin: '12px 20px 0' } }, syncNotice), storageNotice && h('div', { className: 'notice warning', style: { margin: '12px 20px 0' } }, storageNotice),     activePage === 'dashboard' ? h(Dashboard, { data, go: setPage, client, refresh }) : activePage === 'pos' ? h(POS, { client, data, refresh, applySale, applyCustomer, online, setOnline, go: setPage }) : activePage === 'users' ? h(UsersAdmin, { client }) : activePage === 'returns' ? h(ReturnsPage, { data, client, refresh }) : activePage === 'reports' ? h(Reports, { data, client }) : activePage === 'purchases' ? h(Purchases, { data, client, refresh }) : activePage === 'settings' ? h(Settings, { data, client }) : activePage === 'warehouse' ? h(WarehousePage, { data, client, refresh }) : h(DataPage, { page: activePage, data, client, refresh })));
    navOpen && h('div', { className: 'menu-backdrop', onClick: () => setNavOpen(false) });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    navigator.serviceWorker.register('/sw.js').then(function() {
      console.log('Service Worker registered');
    }).catch(function(err) {
      console.log('Service Worker failed:', err);
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(h(App));
