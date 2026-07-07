/**
 * Multer file shape (memory storage), typed locally so we don't depend on @types/multer. Controllers
 * receive `UploadedFile` from `@UploadedFile()`; services accept the narrower `FileUpload` (a
 * structural subset) so they don't care about the original filename.
 */
export interface UploadedFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export interface FileUpload {
  buffer: Buffer;
  mimetype: string;
  size: number;
}
