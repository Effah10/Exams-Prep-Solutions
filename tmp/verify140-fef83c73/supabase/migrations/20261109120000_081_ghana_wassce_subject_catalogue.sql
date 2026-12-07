-- Migration 081: ensure Ghana WASSCE system subjects exist for Tutor sources admin classification.
-- Idempotent by slug. Preserves the four existing Phase One subject IDs and names.
-- New rows are inactive so public/student discovery keeps treating them as catalogue-only
-- until learning content is intentionally published. Admin listSubjects(true) still loads them.
-- Does not change student tutor pilot allowlisting or create topics/questions.

insert into public.subjects (id, name, slug, description, is_core, is_active, display_order)
values
  (
    gen_random_uuid(),
    'General Agriculture',
    'general-agriculture',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    5
  ),
  (
    gen_random_uuid(),
    'Animal Husbandry',
    'animal-husbandry',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    6
  ),
  (
    gen_random_uuid(),
    'Crop Husbandry and Horticulture',
    'crop-husbandry-and-horticulture',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    7
  ),
  (
    gen_random_uuid(),
    'Fisheries',
    'fisheries',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    8
  ),
  (
    gen_random_uuid(),
    'Forestry',
    'forestry',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    9
  ),
  (
    gen_random_uuid(),
    'Biology',
    'biology',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    10
  ),
  (
    gen_random_uuid(),
    'Chemistry',
    'chemistry',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    11
  ),
  (
    gen_random_uuid(),
    'Physics',
    'physics',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    12
  ),
  (
    gen_random_uuid(),
    'Mathematics (Elective)',
    'mathematics-elective',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    13
  ),
  (
    gen_random_uuid(),
    'Geography',
    'geography',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    14
  ),
  (
    gen_random_uuid(),
    'French',
    'french',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    15
  ),
  (
    gen_random_uuid(),
    'Music',
    'music',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    16
  ),
  (
    gen_random_uuid(),
    'ICT (Elective)',
    'ict-elective',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    17
  ),
  (
    gen_random_uuid(),
    'Business Management',
    'business-management',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    18
  ),
  (
    gen_random_uuid(),
    'Financial Accounting',
    'financial-accounting',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    19
  ),
  (
    gen_random_uuid(),
    'Principles of Cost Accounting',
    'principles-of-cost-accounting',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    20
  ),
  (
    gen_random_uuid(),
    'Economics',
    'economics',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    21
  ),
  (
    gen_random_uuid(),
    'Typewriting',
    'typewriting',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    22
  ),
  (
    gen_random_uuid(),
    'Clerical Office Duties',
    'clerical-office-duties',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    23
  ),
  (
    gen_random_uuid(),
    'Literature in English',
    'literature-in-english',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    24
  ),
  (
    gen_random_uuid(),
    'Technical Drawing',
    'technical-drawing',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    25
  ),
  (
    gen_random_uuid(),
    'Applied Electricity',
    'applied-electricity',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    26
  ),
  (
    gen_random_uuid(),
    'Auto Mechanics',
    'auto-mechanics',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    27
  ),
  (
    gen_random_uuid(),
    'Building Construction',
    'building-construction',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    28
  ),
  (
    gen_random_uuid(),
    'Electronics',
    'electronics',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    29
  ),
  (
    gen_random_uuid(),
    'Metalwork',
    'metalwork',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    30
  ),
  (
    gen_random_uuid(),
    'Woodwork',
    'woodwork',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    31
  ),
  (
    gen_random_uuid(),
    'Management in Living',
    'management-in-living',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    32
  ),
  (
    gen_random_uuid(),
    'Clothing and Textiles',
    'clothing-and-textiles',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    33
  ),
  (
    gen_random_uuid(),
    'Foods and Nutrition',
    'foods-and-nutrition',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    34
  ),
  (
    gen_random_uuid(),
    'General Knowledge in Art',
    'general-knowledge-in-art',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    35
  ),
  (
    gen_random_uuid(),
    'Textiles',
    'textiles',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    36
  ),
  (
    gen_random_uuid(),
    'Graphic Design',
    'graphic-design',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    37
  ),
  (
    gen_random_uuid(),
    'Picture Making',
    'picture-making',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    38
  ),
  (
    gen_random_uuid(),
    'Basketry',
    'basketry',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    39
  ),
  (
    gen_random_uuid(),
    'Ceramics',
    'ceramics',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    40
  ),
  (
    gen_random_uuid(),
    'Jewellery',
    'jewellery',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    41
  ),
  (
    gen_random_uuid(),
    'Leatherwork',
    'leatherwork',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    42
  ),
  (
    gen_random_uuid(),
    'Sculpture',
    'sculpture',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    43
  ),
  (
    gen_random_uuid(),
    'Christian Religious Studies',
    'christian-religious-studies',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    44
  ),
  (
    gen_random_uuid(),
    'Arabic',
    'arabic',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    45
  ),
  (
    gen_random_uuid(),
    'Government',
    'government',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    46
  ),
  (
    gen_random_uuid(),
    'History',
    'history',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    47
  ),
  (
    gen_random_uuid(),
    'Islamic Religious Studies',
    'islamic-religious-studies',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    48
  ),
  (
    gen_random_uuid(),
    'West Africa Traditional Religion',
    'west-africa-traditional-religion',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    49
  ),
  (
    gen_random_uuid(),
    'Dagaare',
    'dagaare',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    50
  ),
  (
    gen_random_uuid(),
    'Dagbani',
    'dagbani',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    51
  ),
  (
    gen_random_uuid(),
    'Dangme',
    'dangme',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    52
  ),
  (
    gen_random_uuid(),
    'Ewe',
    'ewe',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    53
  ),
  (
    gen_random_uuid(),
    'Ga',
    'ga',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    54
  ),
  (
    gen_random_uuid(),
    'Gonja',
    'gonja',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    55
  ),
  (
    gen_random_uuid(),
    'Kasem',
    'kasem',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    56
  ),
  (
    gen_random_uuid(),
    'Nzema',
    'nzema',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    57
  ),
  (
    gen_random_uuid(),
    'Twi (Akuapem)',
    'twi-akuapem',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    58
  ),
  (
    gen_random_uuid(),
    'Twi (Asante)',
    'twi-asante',
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    false,
    false,
    59
  )
on conflict (slug) do nothing;

-- Keep core display order stable for the existing Phase One rows without renaming them.
update public.subjects set display_order = 1, is_core = true where slug = 'english-language';
update public.subjects set display_order = 2, is_core = true where slug = 'mathematics';
update public.subjects set display_order = 3, is_core = true where slug = 'integrated-science';
update public.subjects set display_order = 4, is_core = true where slug = 'social-studies';
