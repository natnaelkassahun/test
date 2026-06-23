// bingoWorker.js
const { parentPort, workerData } = require("worker_threads");
const { checkPatterns } = require("./bingoPatterns");

(() => {
  try {
    const { stake, drawNumber, primaryPattern, drawnNumbers, players } = workerData;

    const winners = [];
    for (const p of players) {
      // card is 25-length array -> 5x5 matrix
      const matrix = [];
      for (let i = 0; i < p.card.length; i += 5) {
        matrix.push(p.card.slice(i, i + 5));
      }
      const result = checkPatterns(matrix, primaryPattern, drawnNumbers);
      if (result.matchedPattern) {
        winners.push({ pid: p.pid });
      }
    }

    if (winners.length > 0) {
      parentPort.postMessage({ type: "win", winners });
    } else {
      parentPort.postMessage({ type: "lose" });
    }
  } catch (err) {
    // Never crash the main thread—report lose and exit
    try { parentPort.postMessage({ type: "lose" }); } catch (_) {}
  }
})();
