const http = require('https');

const SHEET_ID = '1sl21x_EG38ItwBV9Un2bgVSx4mduh5tl1cvgH-qMDfU';
const GIDS = {
    hot: '61331774',
    wealth: '647360787',
    advisory: '1418765392'
};

function fetchCsv(gid) {
    return new Promise((resolve, reject) => {
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${gid}`;
        http.get(url, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
        }).on('error', err => reject(err));
    });
}

async function testFetch() {
    for (const [key, gid] of Object.entries(GIDS)) {
        try {
            const csv = await fetchCsv(gid);
            console.log(`=== GID ${key} (${gid}) ===`);
            console.log(`Length: ${csv.length}`);
            const lines = csv.split('\n');
            console.log(`Line count: ${lines.length}`);
            console.log(`First 3 lines:\n`, lines.slice(0, 3).join('\n'));
        } catch (e) {
            console.error(`Error fetching GID ${key}:`, e.message);
        }
    }
}

testFetch();
