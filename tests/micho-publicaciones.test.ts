import { beforeEach, describe, expect, it } from 'vitest';
import { esPublicacion, marcarPublicacion, publicacionesDe } from '@/lib/micho/publicaciones';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

describe('dónde está publicado cada producto', () => {
  it('marca y desmarca cada lugar por separado', () => {
    expect(publicacionesDe('gato').size).toBe(0);
    marcarPublicacion('gato', 'ml', true);
    marcarPublicacion('gato', 'cults', true);
    expect([...publicacionesDe('gato').keys()].sort()).toEqual(['cults', 'ml']);
    expect(publicacionesDe('busto').size).toBe(0);

    marcarPublicacion('gato', 'cults', false);
    expect([...publicacionesDe('gato').keys()]).toEqual(['ml']);
  });

  it('marcarlo otra vez conserva el día en que se marcó', () => {
    marcarPublicacion('gato', 'tienda', true);
    const dia = publicacionesDe('gato').get('tienda');
    expect(dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    marcarPublicacion('gato', 'tienda', true);
    expect(publicacionesDe('gato').get('tienda')).toBe(dia);
  });

  it('solo conoce ML, Tienda y Cults3D', () => {
    expect(['ml', 'tienda', 'cults'].every(esPublicacion)).toBe(true);
    expect(esPublicacion('instagram')).toBe(false);
    expect(esPublicacion(null)).toBe(false);
  });
});
