const TicketModel = require('../../models/TicketModel');

// ==================================================
// All Bingo patterns
// ==================================================
const patterns = {
  default: [
    [1,7,13,19,25],[5,9,13,17,21],[1,5,21,25],
    [1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],
    [4,9,14,19,24],[5,10,15,20,25],
    [1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],
    [16,17,18,19,20],[21,22,23,24,25]
  ],
  anyTwo: [
    [1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],
    [1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],
    [2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],
    [2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],
    [3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25],
    [1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],
    [1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],
    [11,12,13,14,15,6,7,8,9,10],[6,7,8,9,10,16,17,18,19,20],
    [6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],
    [11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25],
    [1,7,13,19,25,5,9,13,17,21]
  ],
  anyVertical: [
    [1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25]
  ],
  any2Vertical: [
    [1,6,11,16,21,2,7,12,17,22],[1,6,11,16,21,3,8,13,18,23],
    [1,6,11,16,21,4,9,14,19,24],[1,6,11,16,21,5,10,15,20,25],
    [2,7,12,17,22,3,8,13,18,23],[2,7,12,17,22,4,9,14,19,24],
    [2,7,12,17,22,5,10,15,20,25],[3,8,13,18,23,4,9,14,19,24],
    [3,8,13,18,23,5,10,15,20,25],[4,9,14,19,24,5,10,15,20,25]
  ],
  anyHorizontal: [
    [1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]
  ],
  any2Horizontal: [
    [1,2,3,4,5,6,7,8,9,10],[1,2,3,4,5,11,12,13,14,15],
    [1,2,3,4,5,16,17,18,19,20],[1,2,3,4,5,21,22,23,24,25],
    [6,7,8,9,10,11,12,13,14,15],[6,7,8,9,10,16,17,18,19,20],
    [6,7,8,9,10,21,22,23,24,25],[11,12,13,14,15,16,17,18,19,20],
    [11,12,13,14,15,21,22,23,24,25],[16,17,18,19,20,21,22,23,24,25]
  ],
  anyDiagonal: [[1,7,13,19,25],[5,9,13,17,21]],
  anyCorner: [[1,2,6,7],[4,5,9,10],[16,17,21,22],[19,20,24,25]],
  any2Corner: [
    [1,2,6,7,4,5,9,10],[1,2,6,7,16,17,21,22],[1,2,6,7,19,20,24,25],
    [4,5,9,10,16,17,21,22],[4,5,9,10,19,20,24,25],[16,17,21,22,19,20,24,25]
  ],
  any3Corner: [
    [1,2,6,7,4,5,9,10,16,17,21,22],
    [1,2,6,7,4,5,9,10,19,20,24,25],
    [1,2,6,7,16,17,21,22,19,20,24,25],
    [4,5,9,10,16,17,21,22,19,20,24,25]
  ],
  allCorner: [[1,2,6,7,4,5,9,10,16,17,21,22,19,20,24,25]],
  all4Corner: [[1,5,21,25]]
};

// ==================================================
// Helpers
// ==================================================
function cardPositionMap(matrix) {
  const flat = matrix.flat();
  const map = {};
  flat.forEach((num, i) => {
    map[i + 1] = num;
  });
  return map;
}

function getPatternMatches(matrix, patternList, drawnNumbers) {
  const posMap = cardPositionMap(matrix);
  return patternList.filter(pattern =>
    pattern.every(pos => pos === 13 || drawnNumbers.includes(posMap[pos]))
  );
}

// ==================================================
// Enhanced Pattern Checking (returns matchedCells)
// ==================================================
function checkPatterns(cartelaMatrix, primaryPattern, drawnNumbers) {
  const patternList = patterns[primaryPattern] || [];
  if (!patternList.length) {
    return {
      matchedPattern: null,
      matchedPatterns: [], // ✅ make sure this exists
      matchedCells: [],
      winDrawNumber: -1,
    };
  }

  const posMap = {};
  cartelaMatrix.flat().forEach((num, i) => (posMap[i + 1] = num));
  const hits = (pat, nums) => pat.every(pos => pos === 13 || nums.includes(posMap[pos]));

  for (let i = 0; i < drawnNumbers.length; i++) {
    const slice = drawnNumbers.slice(0, i + 1);
    for (const pat of patternList) {
      if (hits(pat, slice)) {
        return {
          matchedPattern: primaryPattern,
          matchedPatterns: [primaryPattern], // ✅ add array form
          matchedCells: pat.map(p => p - 1),
          winDrawNumber: i + 1,
        };
      }
    }
  }

  return {
    matchedPattern: null,
    matchedPatterns: [], // ✅ ensure always exists
    matchedCells: [],
    winDrawNumber: -1,
  };
}

// ==================================================
// Weighted Draw Generator
// ==================================================
async function generateWeightedDraw(agent, shop, stake, players, draw, date, maxDraws) {
  try {
    const tickets = await TicketModel.find({
      agent,
      shopName: shop,
      gameID: draw,
      Date: date,
      game: "Bingo",
    }).lean();

    if (!tickets || tickets.length === 0) {
      console.warn(`⚠️ No tickets found for draw=${draw}, using random draw`);
      return pureRandomDraw(maxDraws);
    }

    const frequency = Array(75).fill(0);
    for (const ticket of tickets) {
      for (const entry of ticket.data) {
        const cartela = entry.Cartela;
        if (!Array.isArray(cartela) || cartela.length !== 5) continue;
        for (const row of cartela) {
          for (const num of row) {
            if (num === "FREE" || typeof num !== "number" || num < 1 || num > 75) continue;
            frequency[num - 1]++;
          }
        }
      }
    }

    const numbers = Array.from({ length: 75 }, (_, i) => i + 1);
    const weights = frequency.map(freq => freq + 1);

    const drawnNumbers = [];
    while (drawnNumbers.length < maxDraws && numbers.length > 0) {
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      const rand = Math.random() * totalWeight;
      let cumulative = 0;
      for (let i = 0; i < numbers.length; i++) {
        cumulative += weights[i];
        if (rand <= cumulative) {
          drawnNumbers.push(numbers[i]);
          numbers.splice(i, 1);
          weights.splice(i, 1);
          break;
        }
      }
    }

    return drawnNumbers;
  } catch (err) {
    console.error("Weighted draw error:", err.message);
    return pureRandomDraw(maxDraws);
  }
}

function pureRandomDraw(maxDraws) {
  const drawn = [];
  while (drawn.length < maxDraws) {
    const n = Math.floor(Math.random() * 75) + 1;
    if (!drawn.includes(n)) drawn.push(n);
  }
  return drawn;
}

// NEW: build "win pattern number list" from a flat[25] card and matchedCells (0-based indexes)
// NOTE: ignores "FREE" and any non-number cell values.
function extractWinNumbersFromFlatCard(cardFlat, matchedCells) {
  try {
    if (!Array.isArray(cardFlat) || !Array.isArray(matchedCells)) return [];
    const out = [];
    for (const idx of matchedCells) {
      const v = cardFlat[idx];
      if (typeof v === "number") out.push(v);
      // ignore FREE / invalid
    }
    return out;
  } catch {
    return [];
  }
}

// ==================================================
// Exports
// ==================================================
module.exports = {
  patterns,
  checkPatterns,
  generateWeightedDraw,
  // NEW
  extractWinNumbersFromFlatCard,
};