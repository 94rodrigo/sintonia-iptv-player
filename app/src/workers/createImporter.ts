import Importer from './importer?worker&inline';

/**
 * The code of the worker travels inside the bundle and opens as a Blob: that
 * is the way whose access to the storage was proven on the TV.
 */
export const createImporter = (): Worker => new Importer();
