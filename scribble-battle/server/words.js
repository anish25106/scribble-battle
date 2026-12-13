/**
 * Word bank. Words are grouped by difficulty.
 * Easy = simple objects, Medium = needs more detail, Hard = abstract ideas / computer-science terms.
 */
const WORDS = {
  easy: [
    'cat', 'dog', 'sun', 'house', 'tree', 'car', 'fish', 'apple', 'banana', 'flower', 'moon', 'star', 'book',
    'cup', 'chair', 'ball', 'hat', 'shoe', 'bird', 'cake', 'pizza', 'key', 'door', 'clock', 'cloud', 'rain',
    'boat', 'bed', 'egg', 'heart', 'bus', 'train', 'kite', 'snowman', 'spoon', 'candle', 'bottle', 'umbrella',
    'glasses', 'rabbit', 'duck', 'cow', 'pig', 'frog', 'ice cream', 'lamp', 'mountain', 'bridge', 'balloon',
    'sandwich', 'scissors', 'pencil', 'phone', 'table', 'window', 'butterfly', 'carrot', 'crown', 'ring',
  ],
  medium: [
    'bicycle', 'guitar', 'castle', 'rainbow', 'dinosaur', 'pirate', 'volcano', 'robot', 'lighthouse', 'penguin',
    'helicopter', 'spider web', 'campfire', 'telescope', 'backpack', 'skateboard', 'snowflake', 'tornado',
    'sunflower', 'jellyfish', 'hamburger', 'fireworks', 'pyramid', 'treasure map', 'windmill', 'scarecrow',
    'waterfall', 'cactus', 'trampoline', 'roller coaster', 'dragon', 'mermaid', 'magic wand', 'bookshelf',
    'headphones', 'popcorn', 'octopus', 'kangaroo', 'astronaut', 'submarine', 'hot air balloon', 'fire truck',
    'piano', 'ladder', 'tent', 'camera', 'laptop', 'keyboard', 'mouse trap', 'traffic light', 'swimming pool',
  ],
  hard: [
    'gravity', 'democracy', 'nostalgia', 'traffic jam', 'time machine', 'black hole', 'photosynthesis',
    'earthquake', 'internet', 'solar system', 'bank robbery', 'insomnia', 'evolution', 'teamwork',
    'optical illusion', 'cyber security', 'artificial intelligence', 'global warming', 'jet lag', 'deja vu',
    'stage fright', 'homework', 'recycling', 'midnight', 'customer service', 'inflation', 'database',
    'algorithm', 'firewall', 'cloud computing', 'sleepwalking', 'peer pressure', 'compiler', 'recursion',
    'binary tree', 'operating system', 'social media', 'video game', 'password', 'virus', 'wifi', 'hacker',
    'fingerprint', 'eclipse', 'tsunami', 'friendship', 'imagination', 'deadline', 'exam hall',
  ],
};

const pickRandom = (arr, n, exclude) => {
  const pool = arr.filter((w) => !exclude.has(w));
  const source = pool.length >= n ? pool : arr; // if we ran out of unused words, allow repeats
  const result = [];
  const copy = [...source];
  while (result.length < n && copy.length) {
    result.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
  }
  return result;
};

/**
 * Returns 3 word choices for the drawer.
 * difficulty = 'easy' | 'medium' | 'hard' | 'mixed' (mixed = one of each level)
 */
function getChoices(difficulty, usedWords) {
  if (difficulty === 'mixed') {
    return ['easy', 'medium', 'hard'].map((level) => ({
      word: pickRandom(WORDS[level], 1, usedWords)[0],
      difficulty: level,
    }));
  }
  const level = WORDS[difficulty] ? difficulty : 'easy';
  return pickRandom(WORDS[level], 3, usedWords).map((word) => ({ word, difficulty: level }));
}

module.exports = { WORDS, getChoices };
