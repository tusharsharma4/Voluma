import type { BookEntry } from '../types/book';

/**
 * Curated & uploaded PDF and EPUB volumes hosted on Cloudinary CDN.
 * Positive IDs start at 5_000_001 to stay distinct from Gutenberg and Open Library IDs.
 */
export const CUSTOM_BOOKS: readonly BookEntry[] = [
  {
    id: 5000001,
    title: 'The Science of Getting Rich',
    author: 'Wallace D. Wattles',
    genre: 'Nonfiction',
    year: 1910,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151082/The_Science_Of_Getting_Rich.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151082/The_Science_Of_Getting_Rich.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#1e3a5f',
    summary:
      'A classic treatise on purposeful creation, focused thought, and practical principles for building lasting prosperity.',
  },
  {
    id: 5000002,
    title: 'Think and Grow Rich',
    author: 'Napoleon Hill',
    genre: 'Nonfiction',
    year: 1937,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151096/Think-And-Grow-Rich.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151096/Think-And-Grow-Rich.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#6b1d2f',
    summary:
      'Hill’s foundational philosophy of personal achievement distilled from decades studying builders, inventors, and leaders.',
  },
  {
    id: 5000003,
    title: 'The Power of Your Subconscious Mind',
    author: 'Joseph Murphy',
    genre: 'Nonfiction',
    year: 1963,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151085/Power_of_The_Subconscious_Mind_-_Joseph_Murphy.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151085/Power_of_The_Subconscious_Mind_-_Joseph_Murphy.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#1e40af',
    summary:
      'An enduring exploration of mental habits, autosuggestion, and how subconscious patterns shape daily confidence and action.',
  },
  {
    id: 5000004,
    title: 'Thinking, Fast and Slow',
    author: 'Daniel Kahneman',
    genre: 'Nonfiction',
    year: 2011,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151129/Daniel_Kahneman_-_Thinking_Fast_and_Slow_2013.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151129/Daniel_Kahneman_-_Thinking_Fast_and_Slow_2013.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#44403c',
    summary:
      'Nobel laureate Daniel Kahneman unpacks the two systems driving human judgment, cognitive biases, and decision-making.',
  },
  {
    id: 5000005,
    title: 'Atomic Habits',
    author: 'James Clear',
    genre: 'Nonfiction',
    year: 2018,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151101/Atomic_habits.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151101/Atomic_habits.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#b45309',
    summary:
      'A practical framework showing how tiny, compounding daily routines reshape identity and produce remarkable long-term results.',
  },
  {
    id: 5000006,
    title: 'The Psychology of Money',
    author: 'Morgan Housel',
    genre: 'Nonfiction',
    year: 2020,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151093/The_Psychology_of_Money.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151093/The_Psychology_of_Money.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#1f2937',
    summary:
      'Nineteen short stories examining the behavioral habits, patience, ego, and luck that govern financial life.',
  },
  {
    id: 5000007,
    title: 'Zero to One',
    author: 'Peter Thiel & Blake Masters',
    genre: 'Nonfiction',
    year: 2014,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151102/Zero_to_One.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151102/Zero_to_One.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#1e3a8a',
    summary:
      'Notes on startups, technological originality, and building enduring companies that create genuinely new value.',
  },
  {
    id: 5000008,
    title: 'Deep Work',
    author: 'Cal Newport',
    genre: 'Nonfiction',
    year: 2016,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151077/Deep_Work.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151077/Deep_Work.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#0f172a',
    summary:
      'Rules for cultivating distraction-free concentration to master complex craft and produce high-value work.',
  },
  {
    id: 5000009,
    title: 'The 7 Habits of Highly Effective People',
    author: 'Stephen R. Covey',
    genre: 'Nonfiction',
    year: 1989,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151093/The_7_Habits_of_Highly_Effective_People.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151093/The_7_Habits_of_Highly_Effective_People.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#1d4ed8',
    summary:
      'A principle-centered guide to personal integrity, proactivity, effective prioritization, and collaborative leadership.',
  },
  {
    id: 5000010,
    title: 'The Power of Now',
    author: 'Eckhart Tolle',
    genre: 'Nonfiction',
    year: 1997,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151076/The_Power_Of_Now_-_Eckhart_Tolle.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151076/The_Power_Of_Now_-_Eckhart_Tolle.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#3f2e21',
    summary:
      'Meditations on present-moment awareness, quieting compulsive thought, and finding inner stillness.',
  },
  {
    id: 5000011,
    title: 'The 48 Laws of Power',
    author: 'Robert Greene',
    genre: 'Nonfiction',
    year: 1998,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151099/The_48_Laws_of_Power.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151099/The_48_Laws_of_Power.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#991b1b',
    summary:
      'Historical case studies across courts, statesmanship, and strategy illustrating three millennia of power dynamics.',
  },
  {
    id: 5000012,
    title: '21 Lessons for the 21st Century',
    author: 'Yuval Noah Harari',
    genre: 'Nonfiction',
    year: 2018,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151078/21-lessons-for-the-21st-century.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151078/21-lessons-for-the-21st-century.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#7c2d12',
    summary:
      'Reflections on artificial intelligence, work, politics, and meaning in a rapidly transforming modern world.',
  },
  {
    id: 5000013,
    title: 'The Subtle Art of Not Giving a F*ck',
    author: 'Mark Manson',
    genre: 'Nonfiction',
    year: 2016,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151099/the-subtle-art-of-not-giving-a-fk-firstnbsped-9780062457714_compress.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151099/the-subtle-art-of-not-giving-a-fk-firstnbsped-9780062457714_compress.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#c2410c',
    summary:
      'A candid look at choosing what truly deserves your attention, embracing limits, and building grounded values.',
  },
  {
    id: 5000014,
    title: 'The Mountain Is You',
    author: 'Brianna Wiest',
    genre: 'Nonfiction',
    year: 2020,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151100/The_Mountain_is_You.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151100/The_Mountain_is_You.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#18181b',
    summary:
      'Insight into understanding self-sabotage, processing emotional resistance, and cultivating intentional self-mastery.',
  },
  {
    id: 5000015,
    title: 'I Will Teach You to Be Rich',
    author: 'Ramit Sethi',
    genre: 'Nonfiction',
    year: 2009,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151081/I_Will_Teach_You_to_Be_Rich.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151081/I_Will_Teach_You_to_Be_Rich.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#14532d',
    summary:
      'A practical system for automating savings, investing wisely, and spending guilt-free on what you value most.',
  },
  {
    id: 5000016,
    title: 'The Millionaire Next Door',
    author: 'Thomas J. Stanley & William D. Danko',
    genre: 'Nonfiction',
    year: 1996,
    coverUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/pg_1,w_600,f_auto,q_auto/v1796151092/The-Millionaire-Next-Door-Surprising-Secrets.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/image/upload/v1796151092/The-Millionaire-Next-Door-Surprising-Secrets.pdf',
    contentType: 'pdf',
    archiveSource: 'cloudinary',
    accentColor: '#166534',
    summary:
      'Research into the quiet habits, frugality, and discipline shared by self-made American households.',
  },
  {
    id: 5000017,
    title: 'Same as Ever',
    author: 'Morgan Housel',
    genre: 'Nonfiction',
    year: 2023,
    coverUrl: '/covers/same-as-ever.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/raw/upload/v1796151083/same-as-ever.epub',
    contentType: 'epub',
    archiveSource: 'cloudinary',
    accentColor: '#374151',
    summary:
      'Stories about timeless human behaviors—risk, greed, storytelling, and expectations—that endure across every era.',
  },
  {
    id: 5000018,
    title: "Don't Believe Everything You Think",
    author: 'Joseph Nguyen',
    genre: 'Nonfiction',
    year: 2022,
    coverUrl: '/covers/dont-believe-everything-you-think.jpg',
    contentUrl:
      'https://res.cloudinary.com/m8nmc0jo/raw/upload/v1796151085/Dont-believe-everything-you-think.epub',
    contentType: 'epub',
    archiveSource: 'cloudinary',
    accentColor: '#27272a',
    summary:
      'A concise guide on separating raw intuition from overthinking to discover calm, clarity, and peace of mind.',
  },
];
