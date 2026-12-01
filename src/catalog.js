export const exerciseCatalog = [
  {
    key: 'chest-press', name_ar: 'ضغط الصدر بالبار', name_en: 'Barbell Bench Press',
    muscle_ar: 'الصدر', muscle_en: 'Chest', equipment: 'barbell', level: 'intermediate',
    instructions_ar: 'استلقِ وثبت القدمين. أنزل البار بتحكم إلى منتصف الصدر ثم ادفعه للأعلى.',
    instructions_en: 'Lie flat with feet planted. Lower the bar under control to mid-chest, then press up.',
    tips_ar: 'حافظ على ثبات لوحي الكتف ولا تقفل المرفقين بقوة.',
    tips_en: 'Keep shoulder blades stable and avoid forcefully locking the elbows.',
    alternatives: ['chest-dumbbell-press', 'chest-push-up']
  },
  {
    key: 'chest-dumbbell-press', name_ar: 'ضغط الصدر بالدمبل', name_en: 'Dumbbell Chest Press',
    muscle_ar: 'الصدر', muscle_en: 'Chest', equipment: 'dumbbell', level: 'beginner',
    instructions_ar: 'ثبت ظهرك على المقعد. أنزل الدمبلين بجانب الصدر ثم ادفعهما للأعلى.',
    instructions_en: 'Keep your back on the bench. Lower dumbbells beside the chest, then press upward.',
    tips_ar: 'استخدم مدى حركة مريحًا وتحكمًا متساويًا بالجانبين.',
    tips_en: 'Use a comfortable range of motion and control both sides evenly.',
    alternatives: ['chest-press', 'chest-push-up']
  },
  {
    key: 'chest-push-up', name_ar: 'تمرين الضغط', name_en: 'Push-Up',
    muscle_ar: 'الصدر', muscle_en: 'Chest', equipment: 'bodyweight', level: 'beginner',
    instructions_ar: 'اتخذ وضعية اللوح. اخفض الصدر بتحكم ثم ادفع الأرض حتى تعود للبداية.',
    instructions_en: 'Start in a plank. Lower your chest with control, then push the floor away.',
    tips_ar: 'حافظ على خط مستقيم من الرأس إلى الكعبين.',
    tips_en: 'Maintain a straight line from head to heels.',
    alternatives: ['chest-press', 'chest-dumbbell-press']
  },
  {
    key: 'back-row', name_ar: 'تجديف بالبار', name_en: 'Barbell Row',
    muscle_ar: 'الظهر', muscle_en: 'Back', equipment: 'barbell', level: 'intermediate',
    instructions_ar: 'اثنِ الورك مع ظهر محايد. اسحب البار نحو أسفل الأضلاع ثم اخفضه ببطء.',
    instructions_en: 'Hinge at the hips with a neutral back. Row the bar toward the lower ribs and lower slowly.',
    tips_ar: 'تجنب تدوير أسفل الظهر أثناء السحب.',
    tips_en: 'Avoid rounding your lower back while pulling.',
    alternatives: ['back-cable-row', 'back-dumbbell-row']
  },
  {
    key: 'back-dumbbell-row', name_ar: 'تجديف بالدمبل', name_en: 'One-Arm Dumbbell Row',
    muscle_ar: 'الظهر', muscle_en: 'Back', equipment: 'dumbbell', level: 'beginner',
    instructions_ar: 'اسند يدًا على المقعد. اسحب الدمبل نحو الورك ثم أعده بتحكم.',
    instructions_en: 'Brace one hand on a bench. Pull the dumbbell toward your hip, then lower with control.',
    tips_ar: 'أبقِ الجذع ثابتًا ولا تستخدم الاندفاع.',
    tips_en: 'Keep your torso stable and avoid momentum.',
    alternatives: ['back-row', 'back-cable-row']
  },
  {
    key: 'back-cable-row', name_ar: 'تجديف بالكابل', name_en: 'Seated Cable Row',
    muscle_ar: 'الظهر', muscle_en: 'Back', equipment: 'cable', level: 'beginner',
    instructions_ar: 'اجلس بجذع ثابت. اسحب المقبض باتجاه البطن ثم مد الذراعين ببطء.',
    instructions_en: 'Sit tall with a steady torso. Pull the handle to your abdomen, then extend slowly.',
    tips_ar: 'ابدأ الحركة بسحب لوحي الكتف للخلف.',
    tips_en: 'Initiate the pull by drawing the shoulder blades back.',
    alternatives: ['back-row', 'back-dumbbell-row']
  },
  {
    key: 'shoulder-press', name_ar: 'ضغط الكتف بالدمبل', name_en: 'Dumbbell Shoulder Press',
    muscle_ar: 'الأكتاف', muscle_en: 'Shoulders', equipment: 'dumbbell', level: 'intermediate',
    instructions_ar: 'اجلس مع دعم الظهر. ابدأ والدمبلان بمحاذاة الكتفين وادفعهما للأعلى.',
    instructions_en: 'Sit with back support. Start with dumbbells at shoulder level and press overhead.',
    tips_ar: 'لا تبالغ في تقويس أسفل الظهر.',
    tips_en: 'Avoid excessive arching through the lower back.',
    alternatives: ['shoulder-machine-press', 'shoulder-bodyweight-raise']
  },
  {
    key: 'shoulder-machine-press', name_ar: 'ضغط الكتف على الجهاز', name_en: 'Machine Shoulder Press',
    muscle_ar: 'الأكتاف', muscle_en: 'Shoulders', equipment: 'machine', level: 'beginner',
    instructions_ar: 'اضبط المقعد بحيث تكون المقابض عند مستوى الكتفين. ادفع للأعلى ثم عد ببطء.',
    instructions_en: 'Set the seat so handles align with your shoulders. Press up and return slowly.',
    tips_ar: 'استخدم وزنًا يسمح بحركة كاملة ومتحكم بها.',
    tips_en: 'Choose a load that allows a full, controlled range.',
    alternatives: ['shoulder-press', 'shoulder-bodyweight-raise']
  },
  {
    key: 'shoulder-bodyweight-raise', name_ar: 'رفع الكتف بوزن الجسم', name_en: 'Pike Push-Up',
    muscle_ar: 'الأكتاف', muscle_en: 'Shoulders', equipment: 'bodyweight', level: 'intermediate',
    instructions_ar: 'ارفع الوركين لوضعية حرف V. اخفض الرأس بين اليدين ثم ادفع للأعلى.',
    instructions_en: 'Lift your hips into an inverted V. Lower your head between your hands, then press up.',
    tips_ar: 'عدّل مدى الحركة بما يناسب مستوى التحكم لديك.',
    tips_en: 'Scale the range of motion to your current control.',
    alternatives: ['shoulder-press', 'shoulder-machine-press']
  },
  {
    key: 'biceps-curl', name_ar: 'ثني الذراع بالدمبل', name_en: 'Dumbbell Biceps Curl',
    muscle_ar: 'العضلة ذات الرأسين', muscle_en: 'Biceps', equipment: 'dumbbell', level: 'beginner',
    instructions_ar: 'قف بثبات والذراعان بجانب الجسم. اثنِ المرفقين وارفع الدمبلين ثم اخفضهما ببطء.',
    instructions_en: 'Stand tall with arms at your sides. Curl both dumbbells, then lower slowly.',
    tips_ar: 'أبقِ المرفقين قريبين من الجذع.',
    tips_en: 'Keep elbows close to your torso.',
    alternatives: ['biceps-cable-curl', 'biceps-barbell-curl']
  },
  {
    key: 'biceps-barbell-curl', name_ar: 'ثني الذراع بالبار', name_en: 'Barbell Curl',
    muscle_ar: 'العضلة ذات الرأسين', muscle_en: 'Biceps', equipment: 'barbell', level: 'beginner',
    instructions_ar: 'أمسك البار بقبضة مريحة. ارفع باتجاه الصدر دون تحريك الكتفين ثم اخفضه.',
    instructions_en: 'Grip the bar comfortably. Curl toward your chest without swinging your shoulders.',
    tips_ar: 'تجنب تأرجح الجذع لرفع الوزن.',
    tips_en: 'Avoid swinging your torso to move the load.',
    alternatives: ['biceps-cable-curl', 'biceps-curl']
  },
  {
    key: 'biceps-cable-curl', name_ar: 'ثني الذراع بالكابل', name_en: 'Cable Biceps Curl',
    muscle_ar: 'العضلة ذات الرأسين', muscle_en: 'Biceps', equipment: 'cable', level: 'beginner',
    instructions_ar: 'قف أمام الكابل مع ثبات المرفقين. اثنِ الذراعين ثم أعدهما ببطء.',
    instructions_en: 'Stand facing the cable with elbows steady. Curl, then extend slowly.',
    tips_ar: 'حافظ على شد مستمر دون انحناء الرسغ.',
    tips_en: 'Maintain steady tension without bending the wrists.',
    alternatives: ['biceps-curl', 'biceps-barbell-curl']
  },
  {
    key: 'triceps-pushdown', name_ar: 'دفع الترايسبس بالكابل', name_en: 'Cable Triceps Pushdown',
    muscle_ar: 'العضلة ثلاثية الرؤوس', muscle_en: 'Triceps', equipment: 'cable', level: 'beginner',
    instructions_ar: 'ثبت المرفقين بجانب الجسم. ادفع المقبض للأسفل حتى تمتد الذراعان ثم عد بتحكم.',
    instructions_en: 'Pin elbows to your sides. Press the handle down to extend, then return under control.',
    tips_ar: 'حافظ على الكتفين ثابتين.',
    tips_en: 'Keep your shoulders still.',
    alternatives: ['triceps-dumbbell-extension', 'triceps-push-up']
  },
  {
    key: 'triceps-dumbbell-extension', name_ar: 'مد الترايسبس بالدمبل', name_en: 'Dumbbell Triceps Extension',
    muscle_ar: 'العضلة ثلاثية الرؤوس', muscle_en: 'Triceps', equipment: 'dumbbell', level: 'intermediate',
    instructions_ar: 'أمسك الدمبل فوق الرأس. اثنِ المرفقين خلف الرأس ثم مد الذراعين للأعلى.',
    instructions_en: 'Hold a dumbbell overhead. Bend elbows behind your head, then extend upward.',
    tips_ar: 'حافظ على حركة المرفقين ضمن مدى مريح.',
    tips_en: 'Keep elbow movement within a comfortable range.',
    alternatives: ['triceps-pushdown', 'triceps-push-up']
  },
  {
    key: 'triceps-push-up', name_ar: 'ضغط ضيق', name_en: 'Close-Grip Push-Up',
    muscle_ar: 'العضلة ثلاثية الرؤوس', muscle_en: 'Triceps', equipment: 'bodyweight', level: 'intermediate',
    instructions_ar: 'اتخذ وضعية الضغط مع تقارب اليدين. اخفض الجسم بتحكم ثم ادفع للأعلى.',
    instructions_en: 'Set up for a push-up with hands closer together. Lower with control, then press up.',
    tips_ar: 'حافظ على الرسغين والكتفين في وضع مريح.',
    tips_en: 'Keep wrists and shoulders in a comfortable position.',
    alternatives: ['triceps-pushdown', 'triceps-dumbbell-extension']
  },
  {
    key: 'legs-squat', name_ar: 'القرفصاء بالبار', name_en: 'Barbell Back Squat',
    muscle_ar: 'الأرجل', muscle_en: 'Legs', equipment: 'barbell', level: 'intermediate',
    instructions_ar: 'ثبت البار على أعلى الظهر. اثنِ الوركين والركبتين معًا ثم ادفع الأرض للعودة.',
    instructions_en: 'Rest the bar across your upper back. Bend hips and knees, then drive through the floor.',
    tips_ar: 'حافظ على ثبات القدمين والركبتين بمحاذاة أصابع القدم.',
    tips_en: 'Keep feet planted and knees tracking over your toes.',
    alternatives: ['legs-machine-press', 'legs-bodyweight-squat']
  },
  {
    key: 'legs-machine-press', name_ar: 'ضغط الأرجل على الجهاز', name_en: 'Leg Press',
    muscle_ar: 'الأرجل', muscle_en: 'Legs', equipment: 'machine', level: 'beginner',
    instructions_ar: 'ضع القدمين على المنصة. اخفضها حتى مدى مريح ثم ادفع دون قفل الركبتين.',
    instructions_en: 'Place feet on the platform. Lower to a comfortable depth, then press without locking knees.',
    tips_ar: 'أبقِ أسفل الظهر ملاصقًا للمقعد.',
    tips_en: 'Keep your lower back supported by the seat.',
    alternatives: ['legs-squat', 'legs-bodyweight-squat']
  },
  {
    key: 'legs-bodyweight-squat', name_ar: 'قرفصاء بوزن الجسم', name_en: 'Bodyweight Squat',
    muscle_ar: 'الأرجل', muscle_en: 'Legs', equipment: 'bodyweight', level: 'beginner',
    instructions_ar: 'قف بوزن موزع على القدمين. ادفع الوركين للخلف وانزل ثم عد للوقوف.',
    instructions_en: 'Stand with weight balanced on your feet. Sit hips back, lower, then stand tall.',
    tips_ar: 'اختر عمقًا تحافظ فيه على توازن القدمين.',
    tips_en: 'Use a depth where you can keep your balance.',
    alternatives: ['legs-squat', 'legs-machine-press']
  },
  {
    key: 'core-plank', name_ar: 'بلانك', name_en: 'Forearm Plank',
    muscle_ar: 'الجذع', muscle_en: 'Core', equipment: 'bodyweight', level: 'beginner',
    instructions_ar: 'ارتكز على الساعدين وأطراف القدمين. حافظ على الجسم مستقيمًا وتنفس بهدوء.',
    instructions_en: 'Brace on forearms and toes. Keep your body straight and breathe steadily.',
    tips_ar: 'لا تدع أسفل الظهر يهبط.',
    tips_en: 'Do not let your lower back sag.',
    alternatives: ['core-cable-crunch', 'core-dead-bug']
  },
  {
    key: 'core-cable-crunch', name_ar: 'ثني الجذع بالكابل', name_en: 'Cable Crunch',
    muscle_ar: 'الجذع', muscle_en: 'Core', equipment: 'cable', level: 'intermediate',
    instructions_ar: 'اركع أمام الكابل وثبت الحوض. اثنِ الجذع نحو الأسفل ثم عد ببطء.',
    instructions_en: 'Kneel facing the cable with hips steady. Curl your torso down, then return slowly.',
    tips_ar: 'ابدأ الحركة من الجذع لا من الذراعين.',
    tips_en: 'Initiate the movement through your trunk, not your arms.',
    alternatives: ['core-plank', 'core-dead-bug']
  },
  {
    key: 'core-dead-bug', name_ar: 'ديد باغ', name_en: 'Dead Bug',
    muscle_ar: 'الجذع', muscle_en: 'Core', equipment: 'bodyweight', level: 'beginner',
    instructions_ar: 'استلقِ مع رفع الذراعين والركبتين. مد ذراعًا وساقًا متقابلتين ثم بدّل الجانبين.',
    instructions_en: 'Lie down with arms and knees raised. Extend opposite arm and leg, then switch sides.',
    tips_ar: 'حافظ على أسفل الظهر قريبًا من الأرض.',
    tips_en: 'Keep your lower back gently pressed toward the floor.',
    alternatives: ['core-plank', 'core-cable-crunch']
  }
];

export const foodCatalog = [
  ['grilled-chicken', 'صدر دجاج مشوي', 'Grilled chicken breast', '100 غ', 165, 31, 0, 3.6, 100],
  ['white-rice', 'أرز أبيض مطبوخ', 'Cooked white rice', '150 غ', 130, 2.7, 28.2, 0.3, 150],
  ['basmati-rice', 'أرز بسمتي مطبوخ', 'Cooked basmati rice', '150 غ', 121, 3.5, 25.2, 0.4, 150],
  ['oats', 'شوفان جاف', 'Rolled oats, dry', '40 غ', 389, 16.9, 66.3, 6.9, 40],
  ['egg', 'بيض كامل', 'Whole egg', '50 غ', 143, 12.6, 0.7, 9.5, 50],
  ['tuna', 'تونة بالماء مصفاة', 'Tuna in water, drained', '100 غ', 116, 25.5, 0, 0.8, 100],
  ['lean-beef', 'لحم بقري قليل الدهن مطهو', 'Lean beef, cooked', '100 غ', 217, 26.1, 0, 11.8, 100],
  ['sweet-potato', 'بطاطا حلوة مخبوزة', 'Baked sweet potato', '130 غ', 90, 2, 20.7, 0.2, 130],
  ['banana', 'موز', 'Banana', '118 غ', 89, 1.1, 22.8, 0.3, 118],
  ['greek-yogurt', 'زبادي يوناني قليل الدسم', 'Low-fat Greek yogurt', '170 غ', 73, 10, 3.9, 1.9, 170],
  ['almonds', 'لوز', 'Almonds', '30 غ', 579, 21.2, 21.6, 49.9, 30],
  ['olive-oil', 'زيت زيتون', 'Olive oil', '5 غ', 884, 0, 0, 100, 5],
  ['whole-wheat-bread', 'خبز قمح كامل', 'Whole-wheat bread', '35 غ', 247, 13, 41, 4.2, 35],
  ['lentils', 'عدس مطبوخ', 'Cooked lentils', '100 غ', 116, 9, 20.1, 0.4, 100],
  ['cottage-cheese', 'جبن قريش قليل الدسم', 'Low-fat cottage cheese', '100 غ', 98, 11.1, 3.4, 4.3, 100],
  ['dates', 'تمر', 'Dates', '24 غ', 282, 2.5, 75, 0.4, 24],
  ['avocado', 'أفوكادو', 'Avocado', '50 غ', 160, 2, 8.5, 14.7, 50],
  ['salmon', 'سلمون مطهو', 'Cooked salmon', '100 غ', 206, 22.1, 0, 12.4, 100],
  ['tomato', 'طماطم', 'Tomato', '100 غ', 18, 0.9, 3.9, 0.2, 100],
  ['cucumber', 'خيار', 'Cucumber', '100 غ', 15, 0.7, 3.6, 0.1, 100]
];

export function seedTenantCatalog(db, gymId) {
  const insertExercise = db.prepare(`INSERT OR IGNORE INTO exercises
    (id, gym_id, name, name_ar, name_en, instructions, instructions_en, image_url,
      muscle_group, muscle_group_en, equipment, equipment_en, level, tips, tips_en, source, source_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, '/assets/male-athlete.svg', ?, ?, ?, ?, ?, ?, ?, 'curated', ?)`);
  const exerciseId = (key) => `${gymId}-exercise-${key}`;
  for (const exercise of exerciseCatalog) {
    insertExercise.run(
      exerciseId(exercise.key), gymId, exercise.name_ar, exercise.name_ar, exercise.name_en,
      exercise.instructions_ar, exercise.instructions_en, exercise.muscle_ar, exercise.muscle_en,
      exercise.equipment, exercise.equipment, exercise.level, exercise.tips_ar, exercise.tips_en,
      exercise.key
    );
  }
  const insertAlternative = db.prepare(`INSERT OR IGNORE INTO exercise_alternatives
    (gym_id, exercise_id, alternative_id) VALUES (?, ?, ?)`);
  for (const exercise of exerciseCatalog) {
    for (const alternative of exercise.alternatives) {
      insertAlternative.run(gymId, exerciseId(exercise.key), exerciseId(alternative));
    }
  }

  const insertFood = db.prepare(`INSERT OR IGNORE INTO foods
    (id, gym_id, name, name_ar, name_en, serving_label, serving_weight_g, calories, protein,
      carbs, fats, source, source_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'curated', ?)`);
  for (const [key, nameAr, nameEn, serving, calories, protein, carbs, fats, servingWeight] of foodCatalog) {
    insertFood.run(`${gymId}-food-${key}`, gymId, nameAr, nameAr, nameEn, serving,
      servingWeight, calories, protein, carbs, fats, key);
  }
}
