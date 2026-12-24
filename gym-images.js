/**
 * Ảnh minh họa cho bài tập Gym.
 * Khớp theo TÊN bài (rồi mới tới tên máy), nên bài tự thêm hoặc đã sửa tên vẫn có ảnh đúng.
 * Không ghi gì vào dữ liệu đồng bộ. Nguồn ảnh & giấy phép: gym-img/CREDITS.md
 */
(function (root) {
  'use strict';

  // key: [cách làm, lỗi cần tránh]
  const INFO = {
    'seated-leg-curl': ['Lưng tựa sát ghế, đệm nằm trên cổ chân. Kéo gót xuống dưới ghế rồi thả lên từ từ.', 'Đừng nhấc mông hay giật người lấy đà.'],
    'lying-leg-curl': ['Nằm sấp, gối vừa qua mép ghế, đệm trên gót chân. Kéo gót về phía mông rồi hạ chậm.', 'Đừng nhổng hông lên khỏi ghế.'],
    'hack-squat': ['Lưng và vai áp sát đệm, chân rộng bằng vai. Hạ xuống chậm rồi đạp bằng cả bàn chân.', 'Đừng nhấc gót hoặc để gối chụm vào trong.'],
    'leg-press': ['Lưng dưới ép sát ghế, chân rộng bằng vai. Hạ bàn đạp chậm rồi đạp lên.', 'Đừng khóa cứng gối ở trên hoặc để mông bật khỏi ghế.'],
    'leg-extension': ['Đệm nằm trên cổ chân, gối ngang trục xoay của máy. Đá lên tới gần thẳng, giữ 1 giây rồi hạ chậm.', 'Đừng đá giật hoặc thả rơi tạ.'],
    'hip-adductor': ['Ngồi tựa lưng, đệm ở mặt trong đùi. Khép hai chân lại, giữ 1 giây rồi mở ra chậm.', 'Đừng mở rộng quá mức làm đau háng.'],
    'hip-abductor': ['Ngồi tựa lưng, đệm ở mặt ngoài gối. Đẩy hai chân mở ra, giữ 1 giây rồi khép lại chậm.', 'Đừng để tạ kéo chân bật về.'],
    'standing-calf': ['Mũi chân đứng trên bệ, vai dưới đệm. Hạ gót thấp cho căng bắp chân rồi nhón cao hết cỡ.', 'Đừng nhún gối để đẩy tạ.'],
    'seated-calf': ['Đệm đè trên đùi sát gối, mũi chân trên bệ. Hạ gót thấp rồi nhón cao, giữ 1 giây.', 'Đừng nhún nhanh, biên độ ngắn.'],
    'leg-press-calf': ['Mũi chân đặt ở mép dưới bàn đạp, chân gần thẳng. Chỉ dùng cổ chân đẩy ra rồi thả về chậm.', 'Luôn giữ chốt an toàn, đừng để chân trượt khỏi mép.'],
    'smith-squat': ['Thanh tạ nằm trên cơ cầu vai, chân hơi đưa ra trước. Ngồi xuống chậm rồi đứng lên.', 'Đừng để gối chụm vào trong hoặc cong lưng.'],
    'smith-rdl': ['Gối hơi chùng, đẩy hông ra sau, hạ thanh tạ sát chân tới khi căng đùi sau rồi đứng thẳng lại.', 'Đừng cong lưng hoặc biến thành động tác squat.'],
    'hip-thrust': ['Lưng trên tựa đệm, tạ nằm ngang hông. Đẩy hông lên tới khi thân ngang sàn, siết mông 1 giây.', 'Đừng ưỡn lưng dưới ở trên cùng.'],
    'glute-kickback': ['Đai buộc cổ chân, tay vịn máy. Đá chân thẳng ra sau bằng cơ mông rồi thu về chậm.', 'Đừng võng lưng để đá cao hơn.'],
    'cable-hip-adduction': ['Đai buộc cổ chân phía máy, tay vịn chắc. Kéo chân khép ngang qua thân rồi trả về chậm.', 'Đừng nghiêng người lấy đà.'],
    'incline-chest-press': ['Ngồi tựa lưng, tay nắm ngang ngực trên. Đẩy chéo lên trên rồi hạ chậm.', 'Đừng nhún vai lên hoặc khóa cứng khuỷu.'],
    'incline-press': ['Ghế dốc khoảng 30°, hạ thanh tới ngực trên rồi đẩy thẳng lên.', 'Đừng để khuỷu bè ngang vuông góc với thân.'],
    'chest-press': ['Ngồi tựa lưng, tay nắm ngang giữa ngực. Ép bả vai vào ghế, đẩy ra trước rồi về chậm.', 'Đừng nhấc vai khỏi ghế.'],
    'pec-deck': ['Khuỷu hơi cong, tay ngang ngực. Ép hai tay lại trước ngực, giữ 1 giây rồi mở chậm.', 'Đừng mở tay quá xa ra sau vai.'],
    'cable-fly': ['Khuỷu hơi cong cố định, ép hai tay lại trước ngực như ôm một thân cây.', 'Đừng co duỗi khuỷu thành động tác đẩy.'],
    'shoulder-press': ['Ngồi tựa lưng, tay nắm ngang tai. Đẩy lên trên đầu rồi hạ chậm về ngang tai.', 'Đừng ưỡn lưng khỏi ghế.'],
    'lateral-raise-machine': ['Ngồi thẳng, tay áp vào đệm. Nâng khuỷu ra hai bên tới ngang vai rồi hạ chậm.', 'Đừng rụt vai lên tai.'],
    'lateral-raise': ['Đứng thẳng, khuỷu hơi cong. Nâng tạ ra hai bên tới ngang vai rồi hạ chậm.', 'Đừng lắc người lấy đà.'],
    'cable-lateral-raise': ['Đứng thẳng, khuỷu hơi cong. Kéo tay ra ngang vai rồi trả về chậm.', 'Đừng nghiêng người theo cáp.'],
    'triceps-extension': ['Khuỷu tựa cố định trên đệm. Duỗi thẳng tay, giữ 1 giây rồi gập lại chậm.', 'Đừng nhấc khuỷu khỏi đệm.'],
    'overhead-triceps': ['Khuỷu chỉ lên trên, sát đầu. Duỗi thẳng tay qua đầu rồi hạ chậm ra sau gáy.', 'Đừng bè khuỷu hoặc ưỡn lưng.'],
    'triceps-pushdown': ['Khuỷu kẹp sát thân. Ấn tay xuống tới khi thẳng rồi thả lên tới ngang ngực.', 'Đừng đưa khuỷu ra trước hoặc đè cả người.'],
    'seated-dip': ['Ngồi thẳng lưng, khuỷu sát thân. Ấn tay cầm xuống tới gần thẳng rồi thả lên chậm.', 'Đừng rụt vai lên tai.'],
    'lat-pulldown': ['Đùi kẹp dưới đệm, ưỡn nhẹ ngực. Kéo khuỷu xuống tới khi tay gần ngực trên rồi thả lên chậm.', 'Đừng ngả người ra sau để giật.'],
    'straight-arm-pulldown': ['Tay gần thẳng, hơi cúi người. Kéo tay theo vòng cung xuống sát đùi rồi trả lên chậm.', 'Đừng gập khuỷu.'],
    'seated-row': ['Ngực áp vào đệm. Kéo khuỷu ra sau, siết hai bả vai lại 1 giây rồi duỗi tay chậm.', 'Đừng rời ngực khỏi đệm để giật.'],
    'reverse-fly': ['Ngồi quay mặt vào máy, ngực áp đệm. Mở hai tay ra sau tới ngang vai rồi về chậm.', 'Đừng rụt vai hoặc giật tạ.'],
    'face-pull': ['Kéo dây thừng về phía trán, khuỷu cao ngang vai, tách hai đầu dây ra.', 'Đừng ngả người ra sau.'],
    'machine-curl': ['Khuỷu giữ yên cạnh thân. Cuốn tay lên, siết bắp tay 1 giây rồi hạ chậm.', 'Đừng đưa vai ra trước để lấy đà.'],
    'incline-curl': ['Tựa lưng ghế dốc, tay thả thẳng xuống. Cuốn tạ lên, khuỷu giữ yên rồi hạ chậm.', 'Đừng đưa khuỷu ra trước.'],
    'cable-curl': ['Khuỷu kẹp sát thân. Cuốn tay lên ngang ngực rồi hạ chậm.', 'Đừng ngả người ra sau.'],
    'hammer-curl': ['Lòng bàn tay hướng vào nhau như cầm búa. Cuốn lên, khuỷu sát thân rồi hạ chậm.', 'Đừng lắc người lấy đà.'],
    'ab-crunch-machine': ['Tay nắm hai bên, bàn chân đặt chắc. Cuộn xương sườn về phía hông, thở ra rồi về chậm.', 'Đừng dùng tay kéo thay bụng.'],
    'cable-crunch': ['Quỳ gối, giữ dây thừng sát đầu. Cuộn bụng đưa khuỷu về phía đùi rồi lên chậm.', 'Đừng ngồi xuống gót chân để kéo tạ.'],
    'captains-chair': ['Lưng tựa đệm, cẳng tay tì chắc. Co gối nâng lên và cuộn nhẹ hông, rồi hạ chậm.', 'Đừng đung đưa chân.'],
    'torso-rotation': ['Hông ngồi yên, xoay thân trên bằng cơ bụng sườn, chậm và vừa tầm.', 'Đừng để tạ nặng hoặc xoay giật, dễ đau lưng.'],
    'woodchopper': ['Chân rộng bằng vai, tay gần thẳng. Kéo cáp chéo qua thân bằng cách xoay thân trên.', 'Đừng chỉ kéo bằng tay.']
  };

  const DRAWN = new Set(['ab-crunch-machine', 'captains-chair', 'lateral-raise-machine', 'torso-rotation']);
  const EVERKINETIC = new Set(['incline-chest-press', 'chest-press', 'shoulder-press', 'triceps-extension', 'machine-curl', 'smith-squat', 'seated-dip']);

  // Thứ tự quan trọng: tên cụ thể đứng trước tên chung. Chuỗi thứ ba là ghi chú khi ảnh chỉ gần giống.
  const RULES = [
    [/torso rotation|xoay eo/, 'torso-rotation'],
    [/wood ?chop/, 'woodchopper'],
    [/captain|hanging (leg|knee)|leg raise|knee raise|nang chan/, 'captains-chair'],
    [/cable crunch|quy gap bung/, 'cable-crunch'],
    [/ab crunch|crunch machine|may gap bung/, 'ab-crunch-machine'],
    [/face pull/, 'face-pull'],
    [/reverse (pec|fly|machine)|rear delt|ep vai sau/, 'reverse-fly'],
    [/straight.arm/, 'straight-arm-pulldown'],
    [/kickback/, 'glute-kickback'],
    [/hip thrust|glute drive/, 'hip-thrust', 'Ảnh dùng thanh tạ; ở máy Glute Drive thì đẩy đệm, động tác giống hệt.'],
    [/cable hip add/, 'cable-hip-adduction'],
    [/adductor|adduction|khep dui/, 'hip-adductor'],
    [/abductor|abduction|mo dui/, 'hip-abductor'],
    [/romanian|\brdl\b/, 'smith-rdl'],
    [/^[^/]*standing calf/, 'standing-calf'],
    [/^[^/]*seated calf/, 'seated-calf'],
    [/calf|nhon (mui|bap)/, 'leg-press-calf'],
    [/seated leg curl|dui sau ngoi/, 'seated-leg-curl'],
    [/leg curl|dui sau nam/, 'lying-leg-curl'],
    [/leg extension|da dui/, 'leg-extension'],
    [/hack/, 'hack-squat'],
    [/smith.*squat/, 'smith-squat'],
    [/leg press.*\bcao\b/, 'leg-press', 'Bài này đặt bàn chân CAO hơn trong ảnh, sát mép trên bàn đạp.'],
    [/leg press|dap dui/, 'leg-press'],
    [/cable.*lateral raise|lateral raise.*cable/, 'cable-lateral-raise', 'Ảnh kéo hai tay; tập một tay thì làm từng bên.'],
    [/machine lateral|lateral raise machine|may dang vai/, 'lateral-raise-machine'],
    [/lateral raise|dang vai/, 'lateral-raise'],
    [/shoulder press|may day vai/, 'shoulder-press'],
    [/smith.*incline|incline.*smith/, 'incline-press', 'Ảnh dùng thanh tạ tự do; ở khung Smith thanh tạ chạy theo ray, động tác giống.'],
    [/incline chest press|may day nguc.*(cheo|doc)/, 'incline-chest-press'],
    [/incline (barbell |bench )+press/, 'incline-press'],
    [/incline db/, 'incline-press', 'Ảnh dùng thanh tạ; tập tạ đơn thì mỗi tay một quả, động tác giống.'],
    [/smith ohp/, 'shoulder-press', 'Ảnh dùng máy; ở khung Smith thì đẩy thanh tạ, động tác giống.'],
    [/seated cable row/, 'seated-row', 'Ảnh dùng máy; kéo cáp thì động tác giống.'],
    [/cable.*fly|fly.*cable|crossover/, 'cable-fly', 'Ảnh tập đứng; tập ngồi thì tay di chuyển y như vậy.'],
    [/pec dec|butterfly|ep nguc/, 'pec-deck'],
    [/chest press|may day nguc/, 'chest-press'],
    [/overhead.*tricep|tricep.*overhead|overhead cable rope/, 'overhead-triceps', 'Ảnh dùng tạ đơn; tập cáp thì nắm dây thừng, động tác giống.'],
    [/push.?down/, 'triceps-pushdown'],
    [/triceps? extension|duoi tay sau/, 'triceps-extension'],
    [/\bdips?\b/, 'seated-dip'],
    [/behind.*curl/, 'cable-curl', 'Bài này đứng QUAY LƯNG lại máy, tay kéo từ phía sau thân.'],
    [/cable hammer|hammer.*(cable|rope)/, 'hammer-curl', 'Ảnh dùng tạ đơn; tập cáp thì nắm dây thừng, kiểu cầm giống.'],
    [/hammer curl/, 'hammer-curl'],
    [/incline.*curl/, 'incline-curl'],
    [/cable.*curl|curl.*cable/, 'cable-curl'],
    [/iso.lateral.*curl|curl.*(machine|8031)|machine.*curl|may cuon tay/, 'machine-curl'],
    [/pull ?down.*co dinh/, 'lat-pulldown', 'Ảnh dùng thanh kéo cáp; máy tay đòn cố định thì nắm hai tay cầm, đường kéo giống.'],
    [/lat pull|pull ?down|keo xo/, 'lat-pulldown'],
    [/row.*(tay ngang|high)|high row/, 'seated-row', 'Bài này cầm tay NGANG, khuỷu mở khoảng 45°.'],
    [/seated row|machine row|row machine|may keo lung/, 'seated-row']
  ];

  function normalize(text) {
    return String(text || '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function find(name, machine) {
    for (const text of [normalize(name), normalize(machine)]) {
      if (!text) continue;
      const rule = RULES.find((r) => r[0].test(text));
      if (rule) return { key: rule[1], note: rule[2] || '' };
    }
    return null;
  }

  function details(key) {
    const info = INFO[key];
    if (!info) return null;
    return {
      how: info[0],
      avoid: info[1],
      thumb: `./gym-img/${key}.webp`,
      start: `./gym-img/${key}-0.webp`,
      end: `./gym-img/${key}-1.webp`,
      credit: DRAWN.has(key)
        ? 'Hình vẽ đơn giản để dễ hình dung'
        : (EVERKINETIC.has(key) ? 'Hình: Everkinetic, CC BY-SA 4.0 (đã thu nhỏ)' : 'Ảnh: workout-free-videos, CC0')
    };
  }

  const GymImages = { find, details, keys: Object.keys(INFO) };
  root.GymImages = GymImages;
  if (typeof module !== 'undefined' && module.exports) module.exports = GymImages;
})(typeof window !== 'undefined' ? window : globalThis);
