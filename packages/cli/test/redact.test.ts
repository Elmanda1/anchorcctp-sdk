import { redactUrls } from '../src/redact.js';

describe('redactUrls', () => {
  test.each([
    ['https://base-sepolia.g.alchemy.com/v2/SECRETKEY123', 'https://base-sepolia.g.alchemy.com'],
    ['http://user:pw@localhost:8545/path?token=abc#frag', 'http://localhost:8545'],
    ['fetch failed for https://a.example/x?k=1, retry http://b.example:81/y.', 'fetch failed for https://a.example, retry http://b.example:81.'],
    ['no url here', 'no url here'],
  ])('%s', (input, expected) => {
    expect(redactUrls(input)).toBe(expected);
  });
});
