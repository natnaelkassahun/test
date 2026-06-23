const fs = require('fs');
const path = require('path');

const BINGO_DRAW_FILE = path.join(__dirname, 'bingo_draw.json');
global.BingoJackpot;

function loadBingoDraw() {
    try {
        if (fs.existsSync(BINGO_DRAW_FILE)) {
            const fileContent = fs.readFileSync(BINGO_DRAW_FILE, 'utf-8');
            const data = JSON.parse(fileContent);
            global.BingoDraw = data?.BingoDraw || 100; // Use 1001 as a fallback
            console.log(`KenoDraw loaded successfully: ${global.BingoDraw}`);
        } else {
            console.log('keno_draw.json file not found. Initializing with default KenoDraw value.');
            global.BingoDraw = 100;
            saveBingoDraw(); // Create the file with the default value
        }
    } catch (error) {
        console.error('Error loading KenoDraw:', error.message);
        global.BingoDraw = 100; // Fallback to default value
        saveBingoDraw(); // Attempt to recreate the file with the default value
    }
}

// Save KenoDraw to file
function saveBingoDraw() {
    try {
        const tempFile = `${BINGO_DRAW_FILE}.tmp`; // Use a temporary file for safe writes
        const data = { BingoDraw: global.BingoDraw };
        fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8'); // Write JSON data to temp file
        fs.renameSync(tempFile, BINGO_DRAW_FILE); // Rename temp file to actual file
        console.log(`BingoDraw saved successfully: ${global.BingoDraw}`);
    } catch (error) {
        console.error('Error saving BingoDraw:', error.message);
    }
}



module.exports = {loadBingoDraw,saveBingoDraw};
