// A cover image per post, for the Writing list's banners and the top of each post page (styles/blog.css). Posts have
// no images of their own yet, so each kind borrows an existing site asset: the collage book sticker, the printer
// model's poster still, the cassette sticker (default-theme bakes).
import book from '../assets/collage/book-shadow-def.webp';
import cassette from '../assets/collage/cassette-shadow-def.webp';
import { url } from './sections';

export function postThumb(kind: string): string {
  if (kind === 'build log') return url('models/ice3dp.webp');
  if (kind === 'note') return cassette.src;
  return book.src;
}
