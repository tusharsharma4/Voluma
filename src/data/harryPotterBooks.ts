import type { BookEntry } from '../types/book';

const cloudinaryBase = 'https://res.cloudinary.com/m8nmc0jo/image/upload';

const editions: readonly (Pick<BookEntry, 'id' | 'title' | 'year' | 'accentColor' | 'summary'> & { asset: string })[] = [
  {
    id: 5000019,
    title: "Harry Potter and the Sorcerer's Stone",
    year: 1998,
    accentColor: '#743a32',
    asset: 'v1796505042/harry-potter-sorcerers-stone',
    summary: "The US edition of the first novel follows Harry as he learns he is a wizard and starts his first year at Hogwarts.",
  },
  {
    id: 5000020,
    title: "Harry Potter and the Philosopher's Stone",
    year: 1997,
    accentColor: '#6b4131',
    asset: 'v1796505041/harry-potter-and-the-philosophers-stone-by-jk-rowling-5',
    summary: "The original UK edition of the first novel follows Harry as he discovers the wizarding world and the secrets hidden at Hogwarts.",
  },
  {
    id: 5000021,
    title: 'Harry Potter and the Chamber of Secrets',
    year: 1998,
    accentColor: '#466047',
    asset: 'v1796505041/harry-potter-chamber-of-secret-3',
    summary: 'During his second year at Hogwarts, Harry investigates a series of attacks tied to a legend about a hidden chamber.',
  },
  {
    id: 5000022,
    title: 'Harry Potter and the Prisoner of Azkaban',
    year: 1999,
    accentColor: '#594465',
    asset: 'v1796505878/Book_3_Harry_Potter_And_The_Prisoner_Of_Azkaban_001',
    summary: 'An escaped prisoner casts a shadow over Harry’s third year and forces him to question what he knows about his parents.',
  },
  {
    id: 5000023,
    title: 'Harry Potter and the Goblet of Fire',
    year: 2000,
    accentColor: '#754633',
    asset: 'v1796505042/harry-potter-and-the-goblet-of-fire-4',
    summary: 'Harry is unexpectedly chosen to compete in the Triwizard Tournament, where the final task conceals a danger beyond the competition.',
  },
  {
    id: 5000024,
    title: 'Harry Potter and the Order of the Phoenix',
    year: 2003,
    accentColor: '#34485d',
    asset: 'v1796506087/Harry-Potter-and-the-Order-of-Phoenix-edited',
    summary: 'As the Ministry denies Voldemort’s return, Harry and his friends form a group to teach themselves defensive magic.',
  },
  {
    id: 5000025,
    title: 'Harry Potter and the Half-Blood Prince',
    year: 2005,
    accentColor: '#4e6546',
    asset: 'v1796505042/harry-potter-and-the-half-blood-prince-j.k.-rowling-6',
    summary: 'Harry studies Voldemort’s past with Dumbledore while a mysterious annotated textbook helps him in Potions.',
  },
  {
    id: 5000026,
    title: 'Harry Potter and the Deathly Hallows',
    year: 2007,
    accentColor: '#794832',
    asset: 'v1796505041/harry-potter-and-the-deathly-hallows-j.k.-rowling-7',
    summary: 'Harry, Ron, and Hermione leave Hogwarts to hunt the remaining Horcruxes and confront Voldemort.',
  },
];

export const HARRY_POTTER_BOOKS: readonly BookEntry[] = editions.map(({ asset, ...edition }) => ({
  ...edition,
  author: 'J. K. Rowling',
  genre: 'Fantasy',
  coverUrl: `${cloudinaryBase}/pg_1,w_600,f_auto,q_auto/${asset}.jpg`,
  contentUrl: `${cloudinaryBase}/${asset}.pdf`,
  contentType: 'pdf',
  archiveSource: 'cloudinary',
}));
