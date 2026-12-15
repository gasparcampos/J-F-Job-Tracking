// Valid storage locations for Extra Parts. Edit this list freely; the
// dropdown in extra-part-form-modal.tsx renders whatever's here. Picked
// off the legacy spreadsheet's PLACE list; expand as new racks are added.
export const PLACE_OPTIONS: readonly string[] = [
  'AA-2',
  'AA-3',
  'AA-4',
  'AA-5',
  'AA-6',
  'AA-7',
  'AA-8',
  'RACK-A',
  'RACK-A--1',
  'RACK-A--2',
  'RACK-A--3',
  'RACK-A--4',
  'RACK-A--5',
  'RACK-B',
  'RACK-B--1',
  'RACK-B--2',
  'RACK-B--3',
  'RACK-B--4',
  'RACK-B--5',
  '#39',
  '#40',
  '#41',
  '#42',
  '#43',
  '#44',
  '#45',
  // Places used in Access (imported extra parts), spelled as saved there.
  '#38',
  'AA-1',
  'RACK-AA-1', 'RACK-AA-2', 'RACK-AA-3', 'RACK-AA-4', 'RACK-AA-5', 'RACK-AA-6', 'RACK-AA-8',
  'RACK-B--6', 'RACK-B2',
  'RACK-C', 'RACK-C--1', 'RACK-C--2', 'RACK-C--3', 'RACK-C--4', 'RACK-C--5', 'RACK-C--6', 'RACK-C_3', 'RACK-C_5',
  'RACK-D', 'RACK-D_1', 'RACK-D_2', 'RACK-D_3', 'RACK-D_4', 'RACK-D_5', 'RACK-D_6', 'RACK-D-6', 'RACK-D-7',
  'RACK-E', 'RACK-E--1', 'RACK-E--2', 'RACK-E--3', 'RACK-E--4', 'RACK-E--5', 'RACK-E-3', 'RACK-E1', 'RACK-E2', 'RACK-E3',
  'RACK-F--1', 'RACK-F--2', 'RACK-F--3', 'RACK-F--4', 'RACK-F--5', 'RACK-F--6',
  'D-6', 'E-4', 'F-6',
  'BOX-A', 'BOX-B',
  'FILE 1', 'FILE 2', 'FILE-2', 'FILE -2', 'FILE 3',
  'BLACK CABINET TOP DRAWER',
  'BLACK CABINET 1ST CABINET',
  'BLACK CABINET 2ND DRAWER',
  'BLACK CABINET 2ND DRAWER BACK',
  'BLACK CABINET 3RD DRAWER',
  'BLUE-A',
  'BLUE PALLETT',
  'BODEGA',
  'F-OFFICE',
  'HALL',
  'OUT OF STOCK', 'OUT-STOCK', 'OUTSTOCK',
];

// Fixtures only ever go to AA-8; the Fixture form's FIX PLACE dropdown shows
// just this list (a saved fixture with another place still keeps it).
export const FIXTURE_PLACE_OPTIONS: readonly string[] = ['AA-8'];

// Gages are kept on the marble table.
export const GAGE_PLACE_OPTIONS: readonly string[] = ['MARBLE TABLE'];
