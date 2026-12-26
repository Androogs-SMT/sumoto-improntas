// Catálogo de modelos por marca: al elegir la marca en el registro, el modelo se escoge
// de esta lista en un menú desplegable. Si el modelo no está, la opción "Otro…" permite escribirlo.
// Las marcas sin lista quedan con digitación libre.
export const MODELOS: Record<string, string[]> = {
  Suzuki: [
    'GSX-R1000R', 'HAYABUSA', 'GSX-S1000GT', 'GSX-S1000', 'GSX-8R', 'GSX-8S', 'GSX-8T', 'GSX-8TT',
    'SV650 ABS', 'DR-Z4SM', 'DR-Z4S', 'DR160X', 'DR150 ABS',
    'V-STROM 1050DE', 'V-STROM 800DE', 'V-STROM 250 SX', 'V-STROM 160',
    'GSX-R150 ABS', 'GSX-S150 ABS', 'GIXXER SF 250', 'GIXXER 250', 'GIXXER SF 150 FI ABS', 'GIXXER 150 FI ABS',
    'GN 160', 'GN 125 ABS', 'AX4 ABS',
    'BURGMAN 15', 'BURGMAN STREET 125 FI', 'AVENIS 125', 'ADDRESS NM', 'VIVA FI ABS',
  ],
  Hero: [
    'ECO 100', 'ECO T', 'ECO DELUXE CLÁSICA', 'ECO DELUXE', 'SPLENDOR XPRO',
    'IGNITOR 5S', 'IGNITOR XTECH', 'HUNK 125R', 'HUNK 150 XT', 'HUNK 160R', 'HUNK 160R 4V',
    'XPULSE 200 4V', 'XPULSE 200 PRO 2.0', 'XPULSE 200 PRO 4V', 'XPULSE RALLY', 'XOOM 110', 'XOOM 125',
  ],
  Bajaj: [
    'Boxer CT100 KS', 'Boxer CT100 ES', 'Boxer CT125 Sport', 'Boxer 150X', 'Discover 125 Sport',
    'Pulsar N125', 'Pulsar NS125', 'Pulsar P150', 'Pulsar N160 Pro', 'Pulsar NS160 FI ABS',
    'Pulsar NS200 FI ABS', 'Pulsar N 250', 'Pulsar RS200 FI ABS', 'Pulsar NS400Z', 'Dominar 400 Pro',
    'Torito Básico NG', 'Máxima Cargo Pick Up NG',
  ],
  AKT: [
    'DS 300', 'DS525X', 'DS800X RALLY', 'DS900X', 'RALLY 300', 'RALLY 300 ARENA', 'XRS 180',
    'DYNAMIC PRO CBS', 'DYNAMIC RX FI', 'JET EVO', 'TT200 RALLY', 'TT200 CON ABS', '250 R',
    'CHR 125', 'CR4 125', 'CR4 150', 'CR4 200 PRO', 'NKD 125', 'NKD 125 CLASSIC', 'NKD 125 FP',
    'TTR 125', 'TTR 125 VERDE MILITAR', 'TTR 200', 'TTR 200 ABS',
    'KARGUERO 200 EDICIÓN ESPECIAL', 'KARGUERO 3W 200', 'KARGUERO CARPADO', 'TUK TUK 200',
    'FLEX 125', 'SPECIAL 110 X',
  ],
  Honda: [
    'CB 300F', 'CB 190R 2.0', 'NX 190', 'X-Blade 160', 'CB 125 Hornet', 'CB 125F DLX', 'CB 125F', 'CB 100',
    'XR 300L Tornado', 'XR 190L 2.0', 'XR 150L 2.0', 'Biz 110', 'PCX 160 ABS',
    'DIO LED DLX', 'DIO LED STD', 'Wave 110S', 'Navi', 'Navi Mix', 'Navi Adventure', 'Navi Rally',
  ],
  TVS: [
    'Raider 125', 'Raider 125 FI', 'Raider 125 Racing',
    'Apache 160 Carburada ABS', 'Apache 200 Carburada ABS', 'Apache RTR 160 4V XC FI',
    'Apache 160 FI ABS NG', 'Apache RTR 200 4V XC FI ABS', 'Apache 200 FI ABS NG',
    'Sport 100 ELS', 'Sport 100 KLS Spoke', 'Sport 110 FI', 'Neo NX 110', 'Neo NX 125 FI',
    'Ntorq 125 XConnect', 'Dazz 110', 'King Deluxe',
  ],
  Victory: [
    'MRX 125', 'MRX 125 S', 'MRX 150', 'MRX 200', 'MRX Arizona',
    'Bet ABS', 'Bet ADV', 'New Life 125', 'Advance R 125', 'X1 FI', 'One MP', 'Nitro 125 Facelift',
  ],
  Kymco: ['Agility Fusion'],
  Ceronte: ['Ceronte 200'],
  Zontes: ['Zontes 200 U1'],
};

// 'Suzuki Cali' es la clasificación del inventario del equipo de Cali, pero la moto es la misma:
// usa el catálogo de modelos Suzuki.
MODELOS['Suzuki Cali'] = MODELOS.Suzuki;
