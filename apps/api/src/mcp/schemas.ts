import { z } from 'zod';
import { isValidPathShape } from '../domain/paths.js';
import type { CadKind } from '../domain/schemas.js';

/**
 * Fallback op list for a CAD that predates the `capabilities` field (D11).
 * Every phase-1/2a agent reports FreeCAD without `capabilities`, so this
 * fixed list is the gate until discovery starts reporting `ops[]`.
 *
 * Kept hardcoded rather than imported from `ops-allowlist.json` (repo root):
 * the Docker runtime image only ships `apps/api/dist`, not the repo root, so
 * a runtime read of that fixture would fail in production. The test suite
 * asserts this array stays equal (as a set) to the fixture instead.
 */
export const FREECAD_OPS = [
  'create_box',
  'create_cylinder',
  'create_sphere',
  'create_cone',
  'extrude_rect',
  'create_wedge',
  'extrude_polygon',
  'boolean_cut',
  'boolean_union',
  'boolean_intersect',
  'fillet',
  'chamfer',
  'loft',
  'translate_object',
  'rotate_object',
  'scale_object',
  'read_scene',
  'export_design',
  'create_text_3d',
  'analyze_image_to_cad',
] as const;

/** Native file extension each CAD kind opens (`open_external_design`). */
export const NATIVE_EXTENSIONS: Record<CadKind, readonly string[]> = {
  FreeCAD: ['.fcstd'],
  AutoCAD: ['.dwg'],
  Civil3D: ['.dwg'],
  Blender: ['.blend'],
  SolidWorks: ['.sldprt'],
};

// Shared MCP tool param fragments (design "MCP Tool Catalog"). Every schema
// below is `.strict()` and passed to `registerTool` as a full Zod object (not
// a raw shape) so the MCP SDK preserves strictness at the transport boundary.
const deviceIdFrag = z.uuid().optional();
const cadIdFrag = z.string().min(1).max(64).optional();
const documentIdFrag = z.uuid().optional();
const mmFrag = z.number().finite().positive().max(10000);
const mmOrZeroFrag = z.number().finite().min(0).max(10000);
const coordFrag = z.number().finite().min(-100000).max(100000);
const positionFrag = z.object({ x: coordFrag, y: coordFrag, z: coordFrag }).strict().optional();
const confirmedFrag = z.literal(true);
const pathFrag = z.string().min(1).max(1024).refine(isValidPathShape);
// Display name only — never a path, never reaches the CAD worker.
const nameFrag = z
  .string()
  .regex(/^[A-Za-z0-9 _-]{1,60}$/)
  .optional();
// D5 object addressing: FreeCAD internal `Name` or an AutoCAD handle. A
// dictionary key the worker resolves via `doc.getObject()`, never code/path.
const objectNameFrag = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$|^[0-9A-F]{1,16}$/);
const blenderObjectNameFrag = z.string().regex(/^[A-Za-z0-9 _-]{1,60}$/);
const planeFrag = z.enum(['XY', 'XZ', 'YZ']);

// AutoCAD / Civil 3D 2D drafting. A layer name reaches the agent's LISP
// script as a quoted string, so only a strict character subset is allowed.
const layerFrag = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,31}$/)
  .optional();
const point2dFrag = z.object({ x: coordFrag, y: coordFrag }).strict();

const imageBase64Frag = z
  .string()
  .min(20)
  .max(5_000_000)
  .refine(
    (val) => {
      const s = val.trim();
      if (s.startsWith('data:image/')) {
        return /^data:image\/[a-zA-Z0-9.+_-]+;base64,[A-Za-z0-9+/=]+$/.test(s);
      }
      return /^[A-Za-z0-9+/=\s]+$/.test(s);
    },
    { message: 'Must be a valid raw base64 string or Data URI (data:image/...;base64,...)' },
  );

// ---------------------------------------------------------------------------
// External design & Core primitives (Batch A)
// ---------------------------------------------------------------------------

export const openExternalDesignSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    path: pathFrag,
    name: nameFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const createBoxSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    length: mmFrag,
    width: mmFrag,
    height: mmFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const createCylinderSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    radius: mmFrag,
    height: mmFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const createSphereSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    radius: mmFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const createConeSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    radius1: mmFrag,
    radius2: mmOrZeroFrag,
    height: mmFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const getJobSchema = z.object({ jobId: z.uuid() }).strict();

/** Every batch-A schema; asserted elsewhere to never carry `owner`/`username` (spec "Owner not a parameter"). */
export const batchASchemas = {
  create_box: createBoxSchema,
  create_cylinder: createCylinderSchema,
  create_sphere: createSphereSchema,
  create_cone: createConeSchema,
  get_job: getJobSchema,
} as const;

// ---------------------------------------------------------------------------
// Booleans & Extrusion (Batch B1)
// ---------------------------------------------------------------------------

export const booleanSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: z.uuid(),
    base: objectNameFrag,
    tool: objectNameFrag,
    path: pathFrag.optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const booleanCutSchema = booleanSchema;
export const booleanUnionSchema = booleanSchema;
export const booleanIntersectSchema = booleanSchema;

// A rectangle on `plane` extruded along its normal; the worker maps it onto a box.
export const extrudeRectSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    width: mmFrag,
    height: mmFrag,
    depth: mmFrag,
    plane: planeFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

/** Every batch-B1 schema; asserted alongside batch A to never carry `owner`/`username`. */
export const batchB1Schemas = {
  boolean_cut: booleanCutSchema,
  boolean_union: booleanUnionSchema,
  boolean_intersect: booleanIntersectSchema,
  extrude_rect: extrudeRectSchema,
} as const;

// ---------------------------------------------------------------------------
// Transforms, Scene Inspection & Export (Batch B2)
// ---------------------------------------------------------------------------

const transformBaseShape = {
  deviceId: deviceIdFrag,
  cadId: cadIdFrag,
  documentId: z.uuid(),
  object: objectNameFrag,
  path: pathFrag.optional(),
};

export const translateObjectSchema = z
  .object({
    ...transformBaseShape,
    dx: coordFrag,
    dy: coordFrag,
    dz: coordFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const rotateObjectSchema = z
  .object({
    ...transformBaseShape,
    axis: z.enum(['X', 'Y', 'Z']),
    degrees: z.number().finite().min(-360).max(360),
    confirmed: confirmedFrag,
  })
  .strict();

export const scaleObjectSchema = z
  .object({
    ...transformBaseShape,
    factor: z.number().finite().min(0.001).max(1000),
    confirmed: confirmedFrag,
  })
  .strict();

// No `confirmed`: a read op never mutates the document.
export const readSceneSchema = z
  .object({ deviceId: deviceIdFrag, cadId: cadIdFrag, documentId: z.uuid() })
  .strict();

export const exportDesignSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: z.uuid(),
    format: z.enum(['step', 'stl', 'dxf']),
    confirmed: confirmedFrag,
  })
  .strict();

/** Every batch-B2 schema; asserted alongside batch A/B1 to never carry `owner`/`username`. */
export const batchB2Schemas = {
  translate_object: translateObjectSchema,
  rotate_object: rotateObjectSchema,
  scale_object: scaleObjectSchema,
  read_scene: readSceneSchema,
  export_design: exportDesignSchema,
} as const;

// ---------------------------------------------------------------------------
// Advanced B-Rep CAD Operations (Batch B3)
// ---------------------------------------------------------------------------

export const createWedgeSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    length: mmFrag,
    width: mmFrag,
    height: mmFrag,
    top_length: mmOrZeroFrag.optional(),
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const extrudePolygonSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    points: z
      .array(z.tuple([coordFrag, coordFrag]))
      .min(3)
      .max(100),
    holes: z
      .array(
        z
          .array(z.tuple([coordFrag, coordFrag]))
          .min(3)
          .max(100),
      )
      .max(20)
      .optional(),
    depth: mmFrag,
    plane: planeFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const filletSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: z.uuid(),
    object: objectNameFrag,
    radius: mmFrag,
    edge_indices: z.array(z.number().int().positive()).optional(),
    path: pathFrag.optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const chamferSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: z.uuid(),
    object: objectNameFrag,
    distance: mmFrag,
    edge_indices: z.array(z.number().int().positive()).optional(),
    path: pathFrag.optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const loftSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    sections: z
      .array(
        z
          .array(z.tuple([coordFrag, coordFrag, coordFrag]))
          .min(3)
          .max(100),
      )
      .min(2)
      .max(20),
    solid: z.boolean().optional(),
    ruled: z.boolean().optional(),
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

/** Advanced CAD operations schemas; asserted alongside batch A/B1/B2 to never carry `owner`/`username`. */
export const advancedCadSchemas = {
  create_wedge: createWedgeSchema,
  extrude_polygon: extrudePolygonSchema,
  fillet: filletSchema,
  chamfer: chamferSchema,
  loft: loftSchema,
} as const;

export const batchB3Schemas = advancedCadSchemas;

// ---------------------------------------------------------------------------
// Text 3D & Vision-to-CAD (Phase 5)
// ---------------------------------------------------------------------------

export const createText3dBaseSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    text: z.string().min(1).max(120),
    size: mmFrag,
    thickness: mmFrag,
    mode: z.enum(['flat', 'emboss', 'engrave']).default('flat'),
    target_object: objectNameFrag.optional(),
    plane: planeFrag.default('XY'),
    position: positionFrag,
    tracking: z.number().finite().min(-5).max(50).default(0),
    font: z.string().min(1).max(120).optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const createText3dSchema = createText3dBaseSchema.superRefine((val, ctx) => {
  if ((val.mode === 'emboss' || val.mode === 'engrave') && !val.target_object) {
    ctx.addIssue({
      code: 'custom',
      message: 'target_object is required when mode is emboss or engrave',
      path: ['target_object'],
    });
  }
});

export const analyzeImageToCadBaseSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    image_base64: imageBase64Frag,
    reference_dimension: z
      .object({
        type: z.enum(['width', 'height', 'points']),
        value_mm: mmFrag,
        points: z
          .array(z.tuple([coordFrag, coordFrag]))
          .length(2)
          .optional(),
      })
      .strict()
      .optional(),
    threshold_mode: z.enum(['otsu', 'adaptive', 'canny']).default('otsu'),
    invert: z.boolean().default(false),
    tolerance: z.number().finite().min(0.0001).max(0.1).default(0.0025),
    create_solid: z.boolean().default(false),
    depth: mmFrag.optional(),
    plane: planeFrag.default('XY'),
    position: positionFrag,
    confirmed: z.literal(true).optional(),
  })
  .strict();

export const analyzeImageToCadSchema = analyzeImageToCadBaseSchema.superRefine((val, ctx) => {
  if (val.create_solid) {
    if (val.depth == null) {
      ctx.addIssue({
        code: 'custom',
        message: 'depth is required when create_solid is true',
        path: ['depth'],
      });
    }
    if (val.confirmed !== true) {
      ctx.addIssue({
        code: 'custom',
        message: 'confirmed must be true when create_solid is true',
        path: ['confirmed'],
      });
    }
  }
  if (val.reference_dimension?.type === 'points' && !val.reference_dimension.points) {
    ctx.addIssue({
      code: 'custom',
      message: 'points array is required when reference_dimension type is points',
      path: ['reference_dimension', 'points'],
    });
  }
});

export const phase5CadSchemas = {
  create_text_3d: createText3dSchema,
  analyze_image_to_cad: analyzeImageToCadSchema,
} as const;

// ---------------------------------------------------------------------------
// Workspace Governance
// ---------------------------------------------------------------------------

function requireProjectLocator(
  val: { projectId?: string; documentId?: string; project_dir?: string },
  ctx: z.RefinementCtx,
) {
  if (!val.projectId && !val.documentId && !val.project_dir) {
    ctx.addIssue({
      code: 'custom',
      message: 'At least one of projectId, documentId, or project_dir must be provided.',
      path: ['project_dir'],
    });
  }
}

export const auditProjectStructureBaseSchema = z
  .object({
    deviceId: deviceIdFrag,
    projectId: z.uuid().optional(),
    documentId: documentIdFrag,
    project_dir: pathFrag.optional(),
  })
  .strict();

export const auditProjectStructureSchema =
  auditProjectStructureBaseSchema.superRefine(requireProjectLocator);

export const reorganizeProjectStructureBaseSchema = z
  .object({
    deviceId: deviceIdFrag,
    projectId: z.uuid().optional(),
    documentId: documentIdFrag,
    project_dir: pathFrag.optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const reorganizeProjectStructureSchema =
  reorganizeProjectStructureBaseSchema.superRefine(requireProjectLocator);

export const workspaceSchemas = {
  audit_project_structure: auditProjectStructureSchema,
  reorganize_project_structure: reorganizeProjectStructureSchema,
} as const;

export const governanceSchemas = workspaceSchemas;

// ---------------------------------------------------------------------------
// Blender Mesh Modeling
// ---------------------------------------------------------------------------

export const createBlenderMeshSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    primitive_type: z.enum([
      'cube',
      'cylinder',
      'uv_sphere',
      'icosphere',
      'torus',
      'monkey',
      'grid',
    ]),
    dimensions: z
      .object({
        x: mmFrag,
        y: mmFrag,
        z: mmFrag,
      })
      .strict()
      .optional(),
    subdivisions: z.number().int().min(0).max(4).default(0).optional(),
    location: z
      .object({
        x: coordFrag,
        y: coordFrag,
        z: coordFrag,
      })
      .strict()
      .optional(),
    smooth_shading: z.boolean().default(true).optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const extrudeSubdivideMeshSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    object_name: blenderObjectNameFrag,
    extrude_distance: z.number().finite().min(-10000).max(10000),
    subdivision_levels: z.number().int().min(1).max(5).default(1),
    crease_edges: z.number().finite().min(0.0).max(1.0).optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const displaceSculptMeshSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    object_name: blenderObjectNameFrag,
    displace_strength: z.number().finite().min(-10000).max(10000),
    midlevel: z.number().finite().min(0.0).max(1.0).default(0.5).optional(),
    texture_type: z.enum(['clouds', 'voronoi', 'wood', 'marble', 'musgrave']),
    texture_scale: z.number().finite().positive().max(1000),
    voxel_remesh_size: z.number().finite().positive().max(100).optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const booleanBlenderMeshSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    target_object: blenderObjectNameFrag,
    tool_object: blenderObjectNameFrag,
    operation: z.enum(['difference', 'union', 'intersect']),
    solver: z.enum(['exact', 'fast']).default('exact').optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const exportBlenderSceneSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    format: z.enum(['stl', 'obj', 'gltf', 'glb']),
    apply_modifiers: z.boolean().default(true).optional(),
    confirmed: confirmedFrag,
  })
  .strict();

export const blenderSchemas = {
  create_blender_mesh: createBlenderMeshSchema,
  extrude_subdivide_mesh: extrudeSubdivideMeshSchema,
  displace_sculpt_mesh: displaceSculptMeshSchema,
  boolean_blender_mesh: booleanBlenderMeshSchema,
  export_blender_scene: exportBlenderSceneSchema,
} as const;

// ---------------------------------------------------------------------------
// Civil 3D & 2D Drafting
// ---------------------------------------------------------------------------

// Civil 3D (AutoCAD Core Console with `/product C3D`): trapezoidal
// cross-section solid swept along +Y — road embankment, channel, or levee.
export const extrudeCrossSectionSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    bottom_width: mmFrag,
    top_width: mmFrag,
    height: mmFrag,
    length: mmFrag,
    position: positionFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const civil3dSchemas = {
  extrude_cross_section: extrudeCrossSectionSchema,
} as const;

export const drawPolylineSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    points: z.array(point2dFrag).min(2).max(500),
    closed: z.boolean().optional(),
    elevation: coordFrag.optional(),
    layer: layerFrag,
    confirmed: confirmedFrag,
  })
  .strict()
  .refine((p) => !p.closed || p.points.length >= 3, {
    message: 'A closed polyline needs at least 3 points.',
    path: ['points'],
  });

export const drawCircleSchema = z
  .object({
    deviceId: deviceIdFrag,
    cadId: cadIdFrag,
    documentId: documentIdFrag,
    name: nameFrag,
    radius: mmFrag,
    center: point2dFrag.optional(),
    elevation: coordFrag.optional(),
    layer: layerFrag,
    confirmed: confirmedFrag,
  })
  .strict();

export const deleteObjectSchema = z
  .object({
    ...transformBaseShape,
    confirmed: confirmedFrag,
  })
  .strict();

export const drafting2dSchemas = {
  draw_polyline: drawPolylineSchema,
  draw_circle: drawCircleSchema,
  delete_object: deleteObjectSchema,
} as const;
