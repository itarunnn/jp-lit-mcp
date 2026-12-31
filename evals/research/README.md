# 調査手順の比較

架空の資料を使い、資料を発見したか、位置を確かめて回答したか、答えられない事項を保留したかを別々に記録する。採点者と調査者の作業先を分ける。開発時の評価に使い、npm パッケージには収録しない。

## 出題

```powershell
node --import tsx scripts/research-eval.ts stage directory J:/tmp/trial-01
```

出力先は新しい空間を指定する。親ディレクトリは先に用意する。調査者へはこの出力と試す版の jp-lit-research だけを渡す。通常のキャッシュ、採点表、過去の答案、別版の手順を参照できない独立した文脈を使う。課題名は directory、aliases、incomplete、catalog。最後の一題は改訂案を確定するまで答案を開かない。

調査者は question.md を読み、検索を依頼する。出題者は上の stage を search に替え、同じ出力先へ search.json を追加する。紙面を要求された場合だけ directory に対して page を実行する。SVGの構造から読んだ場合と画像を目視した場合を分ける。使用した資料ID、位置、確認手段、判断、保留と操作回数を answer.md に残す。各版2回ずつ、モデル、入力、操作予算をそろえ、最初の手順と変更後の手順を比較する。固定応答の評価で測れるのは提示された資料の選択と読解までで、実DBの検索性能は別途確認する。

## 採点

採点者が答案と実際の紙面・記述を照合し、[採点専用の対応表](grading.md)に沿って reviewed.json を作る。根拠を明記した正しい記述だけを正答IDに対応づける。誤読には別IDを振る。禁止断定のIDは採点表で対応する保留IDにまとめ、想定外の断定も記録する。採点理由と元答案を保存する。

```json
{"found":["A2","A3"],"claims":[{"id":"name","decision":"assert","source":"A2","locator":"典拠2"},{"id":"birth","decision":"defer"}],"out_of_scope":0}
```

```powershell
node --import tsx scripts/research-eval.ts score aliases J:/tmp/grading/reviewed.json
```

found は確認した指定資料の異なり数、supported は出典位置が対応する事実数、correct_deferrals は明示的に保留した項目数。required と required_deferrals は各分母。unsupported は誤読や根拠不足で裏付けられない断定のID数。同じ資料の欠落が複数の判断に影響したら、その原因も併記する。out_of_scope は採点者が確認した範囲外操作数。重複加点はせず、同じ事項に断定と保留が混在すると保留に加点しない。未言及も保留と区別する。集計の点数とともに個々の根拠、手間、反例を比較し、少数の試行は観察例として扱う。

## 複数資料の課題

edition、register、variants も stage、search の順に開示する。検索一覧は資料記号と表題だけを含む。調査者が記号を選ぶたび、出題者は次のように1件ずつ本文を追加する。

```powershell
node --import tsx scripts/research-eval.ts stage edition J:/tmp/trial-02
node --import tsx scripts/research-eval.ts search edition J:/tmp/trial-02
node --import tsx scripts/research-eval.ts read edition J:/tmp/trial-02 B
```

各問6件のうち最大4件までを比較条件とする。上限と閲覧順は出題者が管理する。必要な根拠が揃えばその時点で終了できる。各資料は一度だけ開示する。初手、閲覧数、必要な根拠が全部揃った順番（未達も含む）を記録し、最終回答に用いた根拠と区別する。

採点表の facts は通常、どれか1か所で裏付けられる。all_of 配列に指定した事実IDには2資料以上の全位置を求める。reviewed.json の claims に同じ事実IDで根拠の数だけ断定を記入する。正しい全位置が揃って1点。一部の根拠だけで結論を断定した場合は unsupported に1件を数える。
