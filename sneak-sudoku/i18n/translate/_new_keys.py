# -*- coding: utf-8 -*-
"""本轮新增 31 条词条的手工译文（8 种语言）。

只是一次性的填表：把 KEY_TABLE 灌进 outbox/<lang>.json 的 t 字段，
再跑 tools/apply.py 回写。填完可以删。
"""

LANGS = ['en-US', 'ja-JP', 'zh-TW', 'ko-KR', 'es-ES', 'fr-FR', 'de-DE', 'ru-RU']

# key -> [en-US, ja-JP, zh-TW, ko-KR, es-ES, fr-FR, de-DE, ru-RU]
KEY_TABLE = {
    '」！难度已自动切到这一档，下一局就是它。': [
        '"! Level switched automatically — the next round is on it."',
        '"！難易度を自動で切り替えました。次の1局はこのレベルです。"',
        '"！難度已自動切換到這一檔，下一局就是它。"',
        '"! 난이도가 자동으로 바뀌었습니다. 다음 판은 이 난이도입니다."',
        '"! La dificultad cambió automáticamente; la siguiente partida será de este nivel."',
        '" ! La difficulté a changé automatiquement ; la prochaine partie sera de ce niveau."',
        '"! Der Schwierigkeitsgrad wurde automatisch gewechselt; die nächste Runde ist diese Stufe."',
        '"! Сложность переключена автоматически; следующая партия будет на этом уровне."',
    ],
    '★ 新纪录': [
        '★ New record', '★ 新記録', '★ 新紀錄', '★ 신기록',
        '★ Nuevo récord', '★ Nouveau record', '★ Neuer Rekord', '★ Новый рекорд',
    ],
    '切换后界面会重启一次以套用新语言': [
        'The interface restarts once after switching to apply the new language',
        '切り替えると新しい言語を適用するために画面が一度再読み込みされます',
        '切換後介面會重新啟動一次以套用新語言',
        '전환하면 새 언어를 적용하기 위해 화면이 한 번 다시 시작됩니다',
        'Al cambiar, la interfaz se reinicia una vez para aplicar el nuevo idioma',
        'Après le changement, l’interface redémarre une fois pour appliquer la nouvelle langue',
        'Nach dem Wechsel startet die Oberfläche einmal neu, um die neue Sprache anzuwenden',
        'После переключения интерфейс перезапустится один раз, чтобы применить новый язык',
    ],
    '），已通关的题目不再随机出现。': [
        '), puzzles already cleared will not come up at random again.',
        '）、クリア済みの問題はランダム出題に現れません。',
        '），已通關的題目不再隨機出現。',
        '), 이미 클리어한 문제는 다시 무작위로 나오지 않습니다.',
        '), los puzzles ya completados no volverán a salir al azar.',
        '), les puzzles déjà terminés ne reviendront pas au hasard.',
        '), bereits gelöste Rätsel erscheinen nicht mehr zufällig.',
        '), уже пройденные головоломки больше не выпадут случайно.',
    ],
    '选中': ['Select', '選択', '選取', '선택', 'Selección', 'Sélection', 'Auswahl', 'Выбор'],
    '：单击格子，或': [
        ': click a cell, or ', '：セルをクリックするか、', '：單擊格子，或',
        ': 칸을 클릭하거나 ', ': haz clic en una celda o ', ' : cliquez sur une case ou ',
        ': Zelle anklicken oder ', ': щёлкните по клетке или ',
    ],
    '移动。': [
        ' to move.', 'で移動します。', '移動。',
        ' 로 이동.', ' para mover.', ' pour vous déplacer.',
        ' zum Bewegen.', ' для перемещения.',
    ],
    '键盘数字': [
        'Number keys', '数字キー', '鍵盤數字', '숫자 키',
        'Teclas numéricas', 'Touches chiffrées', 'Zahlentasten', 'Цифровые клавиши',
    ],
    '（主键盘 / 小键盘均可）': [
        ' (top row or numpad, both work)', '（メインキーボード / テンキーどちらでも）',
        '（主鍵盤 / 數字鍵盤均可）', ' (메인 키보드/숫자 키패드 모두 가능)',
        ' (teclado principal o numérico, ambos valen)',
        ' (clavier principal ou pavé numérique, les deux marchent)',
        ' (Haupttastatur oder Ziffernblock, beides geht)',
        ' (основная клавиатура или нампад — работают обе)',
    ],
    '按一下记笔记': [
        'press once to note', '1回押すとメモ', '按一下記筆記', '한 번 누르면 메모',
        'pulsa una vez para anotar', 'appuyez une fois pour annoter',
        'einmal drücken = Notiz', 'одно нажатие — заметка',
    ],
    '，': [', ', '、', '，'] + [', '] * 5,
    '再按一下变答案': [
        'press again to make it the answer', 'もう1回押すと解答', '再按一下變答案',
        '다시 누르면 정답', 'pulsa otra vez para fijar la respuesta',
        'appuyez encore pour en faire la réponse', 'noch einmal drücken = Antwort',
        'повторное нажатие — ответ',
    ],
    '；写答案会清空该格笔记。': [
        "; writing an answer clears that cell's notes.",
        '；解答を書くとそのセルのメモは消えます。',
        '；寫答案會清空該格筆記。',
        '; 정답을 쓰면 그 칸의 메모가 지워집니다.',
        '; escribir una respuesta borra las notas de esa celda.',
        ' ; écrire une réponse efface les notes de cette case.',
        '; eine Antwort schreiben löscht die Notizen dieser Zelle.',
        '; запись ответа очищает заметки этой клетки.',
    ],
    '数字牌': [
        'Number pad', '数字パネル', '數字牌', '숫자 패드',
        'Panel de números', 'Pavé de chiffres', 'Zahlenleiste', 'Панель цифр',
    ],
    '（右侧 1-9 那列）：': [
        ' (the 1-9 column on the right): ', '（右側の 1-9 の列）：', '（右側 1-9 那列）：',
        ' (오른쪽 1-9 열): ', ' (la columna 1-9 de la derecha): ',
        ' (la colonne 1-9 à droite) : ', ' (die 1-9-Spalte rechts): ',
        ' (столбец 1-9 справа): ',
    ],
    '左击': [
        'left click', '左クリック', '左擊', '왼쪽 클릭',
        'clic izquierdo', 'clic gauche', 'Linksklick', 'левый клик',
    ],
    '写答案，若该格答案就是这个数字则': [
        ' writes the answer; if the cell already holds that digit, it ',
        'で解答を書き、そのセルがすでにその数字なら',
        '寫答案，若該格答案就是這個數字則',
        ' 정답을 씁니다. 그 칸이 이미 그 숫자라면 ',
        ' escribe la respuesta; si la celda ya tiene ese dígito, lo ',
        ' écrit la réponse ; si la case contient déjà ce chiffre, le ',
        ' schreibt die Antwort; ist die Zelle schon diese Ziffer, wird sie ',
        ' записывает ответ; если в клетке уже эта цифра, она её ',
    ],
    '删除答案': [
        'deletes the answer', '解答を削除', '刪除答案', '정답 삭제',
        'borra la respuesta', 'supprime la réponse', 'löscht die Antwort', 'удаляет ответ',
    ],
    '；': ['; ', '；', '；', '; ', '; ', ' ; ', '; ', '; '],
    '右击': [
        'right click', '右クリック', '右擊', '오른쪽 클릭',
        'clic derecho', 'clic droit', 'Rechtsklick', 'правый клик',
    ],
    '记笔记，若已有该数字的笔记则': [
        ' takes a note; if that digit is already noted, it ',
        'でメモし、すでにその数字のメモがあれば',
        '記筆記，若已有該數字的筆記則',
        ' 메모합니다. 이미 그 숫자 메모가 있으면 ',
        ' toma una nota; si ya existe la nota de ese dígito, la ',
        ' prend une note ; si la note de ce chiffre existe déjà, la ',
        ' setzt eine Notiz; ist diese Ziffer schon notiert, wird sie ',
        ' ставит заметку; если заметка с этой цифрой уже есть, она её ',
    ],
    '删除该笔记': [
        'deletes that note', 'そのメモを削除', '刪除該筆記', '그 메모 삭제',
        'borra esa nota', 'supprime cette note', 'löscht diese Notiz', 'удаляет эту заметку',
    ],
    '。': ['.', '。', '。', '.', '.', '.', '.', '.'],
    '笔记': ['Notes', 'メモ', '筆記', '메모', 'Notas', 'Notes', 'Notizen', 'Заметки'],
    '：格内以九分之一小字显示，可': [
        ': shown inside the cell at one-ninth size; they can ',
        '：セル内に九分の一の小さな文字で表示され、',
        '：格內以九分之一小字顯示，可',
        ': 칸 안에 9분의 1 크기 작은 글자로 표시되며 ',
        ': se muestran dentro de la celda a un noveno del tamaño y pueden ',
        ' : affichées dans la case à un neuvième de la taille, elles peuvent ',
        ': werden in der Zelle in ein Neuntel Größe angezeigt und können ',
        ': показываются в клетке мелким шрифтом (1/9) и могут ',
    ],
    '多个共存': [
        'coexist', '複数共存', '多個共存', '여러 개 공존',
        'coexistir', 'coexister', 'nebeneinander bestehen', 'сосуществовать',
    ],
    '；答案与笔记': [
        '; answers and notes are ', '；解答とメモは', '；答案與筆記',
        '; 정답과 메모는 ', '; respuesta y notas son ', ' ; réponse et notes sont ',
        '; Antwort und Notizen sind ', '; ответ и заметки ',
    ],
    '互斥': [
        'mutually exclusive', '排他', '互斥', '상호 배타적',
        'mutuamente excluyentes', 'mutuellement exclusives',
        'schließen sich gegenseitig aus', 'взаимоисключающи',
    ],
    '—— 加笔记会直接删掉原有答案。': [
        ' — adding a note deletes the existing answer outright.',
        '—— メモを追加すると既存の解答はそのまま削除されます。',
        '—— 加筆記會直接刪掉原有答案。',
        ' — 메모를 추가하면 기존 정답이 바로 삭제됩니다.',
        ' — añadir una nota borra directamente la respuesta existente.',
        ' — ajouter une note supprime directement la réponse existante.',
        ' — eine Notiz hinzufügen löscht die bestehende Antwort sofort.',
        ' — добавление заметки сразу удаляет имеющийся ответ.',
    ],
    '橡皮': [
        'Eraser', '消しゴム', '橡皮擦', '지우개',
        'Borrador', 'Gomme', 'Radierer', 'Ластик',
    ],
    '清空该格答案与全部笔记。': [
        " clears that cell's answer and all its notes.",
        'でそのセルの解答と全メモを消します。',
        '清空該格答案與全部筆記。',
        ' 그 칸의 정답과 모든 메모를 지웁니다.',
        ' borra la respuesta y todas las notas de esa celda.',
        ' efface la réponse et toutes les notes de cette case.',
        ' löscht die Antwort und alle Notizen dieser Zelle.',
        ' очищает ответ и все заметки этой клетки.',
    ],
}
