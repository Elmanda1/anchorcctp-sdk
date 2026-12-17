import { redactUrls } from '../src/redact.js';

describe('redactUrls', () => {
  test.each([
    ['https://base-sepolia.g.alchemy.com/v2/SECRETKEY123', 'https://base-sepolia.g.alchemy.com'],
    ['http://user:pw@localhost:8545/path?token=abc#frag', 'http://localhost:8545'],
    ['fetch failed for https://a.example/x?k=1, retry http://b.example:81/y.', 'fetch failed for https://a.example, retry http://b.example:81.'],
    ['no url here', 'no url here'],
    ['bad scheme wss://ws.example/v2/SECRETKEY123', 'bad scheme wss://ws.example'],
    ['upper HTTPS://A.EXAMPLE/v2/SECRETKEY123', 'upper https://a.example'],
    ['quoted "https://a.example/v2/SECRETKEY123"', 'quoted "https://a.example"'],
    ['paren https://a.example/p)SECRETKEY123 end', 'paren https://a.example end'],
    ['custom foo://user:pw@h.example:9/SECRETKEY123', 'custom foo://h.example:9'],
  ])('%s', (input, expected) => {
    expect(redactUrls(input)).toBe(expected);
  });
});
