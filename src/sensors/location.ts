/** GPS で現在地を1回取得する。結果は端末内でだけ使う */
export function getCurrentLocation(): Promise<GeolocationCoordinates> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('この端末・ブラウザでは位置情報が使えません'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p.coords),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? '位置情報が許可されていません（設定 > プライバシーとセキュリティ > 位置情報サービス > Safari）'
              : e.code === 3
                ? '位置情報の取得に時間がかかりすぎました。屋外でもう一度お試しください'
                : '位置情報を取得できませんでした',
          ),
        ),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}
