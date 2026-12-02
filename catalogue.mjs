export const categories = {
  'Retail & Shop': [['Digital tabletop scale',4000],['Price-computing scale',5000],['Label-printing scale',45000]],
  'Platform & Industrial': [['Bench scale',6500],['Digital platform scale',8000],['300 kg platform scale',16500,300],['Heavy-duty floor scale'],['Washdown scale']],
  'Poultry, Livestock & Agriculture': [['Chicken weighing scale'],['Livestock platform scale',18500],['Grain and sack scale'],['Produce scale']],
  'Jewellery & Precision': [['Jewellery scale',7500],['Pocket scale',1400],['Precision balance',55000],['Analytical balance']],
  'Counting & Packing': [['Piece-counting scale',2650],['Platform counting scale',12500],['Checkweigher'],['Packing scale'],['Parcel scale']],
  'Hanging & Crane': [['Digital hanging scale',10000],['2-ton crane scale',14500,2000]],
  'Warehouse & Logistics': [['Pallet scale',70000],['Pallet jack scale with printer'],['Forklift scale'],['Drum scale']],
  'Kitchen & Food': [['Digital kitchen scale'],['Portion-control scale'],['Food-preparation scale']],
  'Personal & Medical': [['Personal body-weight scale',1000],['Baby scale',5000],['Adult and baby scale',12000],['Clinic scale'],['Wheelchair scale']],
  'Weighbridges & Vehicle': [['Pit weighbridge'],['Pitless weighbridge'],['Axle scale'],['Portable wheel load pads']],
  'Industrial Process': [['Hopper weighing system'],['Tank weighing system'],['Silo weighing system'],['Belt weigher'],['Batching scale']],
  'Mechanical': [['Spring balance'],['Beam balance'],['Dial scale'],['Mechanical platform scale']]
};

export const kitchenPhoto = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4f/Escali_digital_kitchen_scale.jpg/330px-Escali_digital_kitchen_scale.jpg';

export const starters = Object.entries(categories).flatMap(([category, models]) =>
  models.map(([name, price = null, capacity = null]) => ({
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name, category, price, capacity,
    increment: '', model: '', features: '', photo: '', illustrative: false,
    price_status: price === null ? 'quote' : 'estimate',
    status: 'draft'
  }))
);
