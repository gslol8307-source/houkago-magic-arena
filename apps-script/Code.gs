/**
 * 放課後魔法アリーナ ― 学校×魔法合体 FPS×格闘 オンライン版（う × へろ HERO）
 *
 * NEON DEFENSE方式: 開くたびにGitHubの最新 index.html を取得して返す。
 * ゲームを更新しても、このCode.gsの貼り直し・再デプロイは不要。
 * （GitHub側の apps-script/index.html を更新するだけで全員に最新版が届く）
 *
 * 初回だけ: このCode.gsを貼って「ウェブアプリ / アクセスできるユーザー: 全員」で
 * デプロイし、発行されたURLを共有する。以後の更新作業はなし。
 */
var GAME_HTML_URL = 'https://raw.githubusercontent.com/gslol8307-source/houkago-magic-arena/main/apps-script/index.html';

function doGet() {
  var html;
  try {
    var res = UrlFetchApp.fetch(GAME_HTML_URL, {
      muteHttpExceptions: true,
      followRedirects: true
    });
    if (res.getResponseCode() !== 200) {
      throw new Error('GitHubから取得できませんでした (HTTP ' + res.getResponseCode() + ')');
    }
    html = res.getContentText('UTF-8');
    if (!html || html.indexOf('放課後魔法アリーナ') === -1) {
      throw new Error('取得した内容がゲームのHTMLではありませんでした');
    }
  } catch (e) {
    html = '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<title>放課後魔法アリーナ</title></head>'
      + '<body style="margin:0;background:#0b1020;color:#fff;font-family:sans-serif;'
      + 'display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center">'
      + '<div style="padding:24px;line-height:1.9">'
      + '<h1 style="font-size:22px">ゲームの読み込みに失敗しました</h1>'
      + '<p>GitHubから最新版を取得できませんでした。<br>'
      + '通信環境を確認して、ページを再読み込みしてください。</p>'
      + '<p style="color:#93a7c9;font-size:13px">' + String(e && e.message || e) + '</p>'
      + '</div></body></html>';
  }
  return HtmlService.createHtmlOutput(html)
    .setTitle('放課後魔法アリーナ ― 学校×魔法 FPS×格闘')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
