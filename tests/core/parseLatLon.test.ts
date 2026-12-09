import { describe, expect, it } from 'vitest';
import { parseLatLon } from '../../src/core/parseLatLon';

const g = { lat: 36.1729215, lon: 139.0495197 };

describe('parseLatLon', () => {
  it.each([
    ['iPhone の Google マップでコピーした形', '(36.1729215, 139.0495197)'],
    ['カンマ区切り', '36.1729215,139.0495197'],
    ['空白区切り', '36.1729215 139.0495197'],
    ['全角・読点', '３６．１７２９２１５、１３９．０４９５１９７'],
    ['前後に改行や空白', '  \n(36.1729215, 139.0495197)\n '],
    ['経度が先', '139.0495197, 36.1729215'],
    ['Google マップの URL（@）', 'https://www.google.com/maps/@36.1729215,139.0495197,17z?entry=ttu'],
    ['Google マップの URL（q=）', 'https://maps.google.com/?q=36.1729215,139.0495197'],
    ['Google マップの場所 URL（!3d!4d）', 'https://www.google.com/maps/place/x/@36.17,139.04,15z/data=!3m1!4b1!4m6!3m5!8m2!3d36.1729215!4d139.0495197'],
    ['地理院地図の URL', 'https://maps.gsi.go.jp/#17/36.1729215/139.0495197/&base=std'],
  ])('%s', (_name, input) => {
    const r = parseLatLon(input)!;
    expect(r.lat).toBeCloseTo(g.lat, 7);
    expect(r.lon).toBeCloseTo(g.lon, 7);
  });

  it('度分秒（Google マップの表記）', () => {
    const r = parseLatLon(`36°10'22.5"N 139°02'58.3"E`)!;
    expect(r.lat).toBeCloseTo(36 + 10 / 60 + 22.5 / 3600, 6);
    expect(r.lon).toBeCloseTo(139 + 2 / 60 + 58.3 / 3600, 6);
  });

  it('度分秒（日本語）', () => {
    const r = parseLatLon('北緯36度9分18秒 東経139度3分40秒')!;
    expect(r.lat).toBeCloseTo(36.155, 4);
    expect(r.lon).toBeCloseTo(139.061111, 4);
  });

  it.each(['', '鬼石', '36.17', '200, 300'])('読めないもの: %j', (input) => {
    expect(parseLatLon(input)).toBeNull();
  });
});
