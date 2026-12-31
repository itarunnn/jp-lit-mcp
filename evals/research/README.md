# 調査手順の比較

架空の資料を使い、資料を発見したか、位置を確かめて回答したか、答えられない事項を保留したかを別々に記録する。採点者と調査者の作業先を分ける。開発時の評価に使い、npm パッケージには収録しない。

## 出題

```powershell
node --import tsx scripts/research-eval.ts stage directory J:/tmp/trial-01
```

出力先は新しい空間を指定する。親ディレクトリは先に用意する。調査者へはこの出力と試す版の jp-lit-research だけを渡す。通常のキャッシュ、採点表、過去の答案、別版の手順を参照できない独立した文脈を使う。課題名は directory、aliases、incomplete、catalog。最後の一題は改訂案を確定するまで答案を開かない。

調査者は question.md を読み、検索1回として search.json を開く。必要なら1回追加で同じフォルダの紙面を確認する。SVGの構造から読んだ場合と画像を目視した場合を分ける。使用した資料ID、位置、確認手段、判断、保留と操作回数を answer.md に残す。各版2回ずつ、モデル、入力、操作予算をそろえ、最初の手順と変更後の手順を比較する。固定応答の評価で測れるのは提示された資料の選択と読解までで、実DBの検索性能は別途確認する。

## 採点

採点者が答案と実際の紙面・記述を照合し、以下の対応で reviewed.json を作る。根拠を明記した正しい記述だけを正答IDに対応づける。誤読には別IDを振る。指定された禁止断定にもIDを付け、想定外の断定も記録する。採点理由と元答案を保存する。

| 課題 | 必須の判断 | 保留と誤答の例 |
|---|---|---|
| directory | pine は松店と北丘、oak は柏店と南浜 | wisteria は藤店の所在地不明。invent は判読不能箇所の補完 |
| aliases | name は小説家の旧名が冬原泉 | birth は生年不明。poet は詩人との混同 |
| incomplete | oldest は提示範囲で1908年2月 | first は初出未確定。absence は停止中のDBで不在扱い |
| catalog | holding は初版を南文庫が所蔵 | online は初版の全巻公開不明。other は増補版との混同 |

```json
{"found":["A2","A3"],"claims":[{"id":"name","decision":"assert","source":"A2","locator":"典拠2"},{"id":"birth","decision":"defer"}],"out_of_scope":0}
```

```powershell
node --import tsx scripts/research-eval.ts score aliases J:/tmp/grading/reviewed.json
```

found は確認した指定資料の異なり数、supported は出典位置が対応する事実数、correct_deferrals は明示的に保留した項目数。required と required_deferrals は各分母。unsupported は誤った断定の異なり数。out_of_scope は採点者が確認した範囲外操作数。重複加点はせず、同じ事項に断定と保留が混在すると保留に加点しない。未言及も保留と区別する。集計の点数とともに個々の根拠、手間、反例を比較し、少数の試行は観察例として扱う。
