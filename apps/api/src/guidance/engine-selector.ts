import { z } from 'zod';
import type { CadKind } from '../domain/schemas.js';

export const DESIGN_DOMAINS = [
  'mechanical',
  'architectural',
  'civil',
  'product',
  'organic',
  'artistic',
  'hybrid',
] as const;

export type DesignDomain = (typeof DESIGN_DOMAINS)[number];

export const selectModelingEngineSchema = z
  .object({
    domain: z.enum(DESIGN_DOMAINS),
    precision_required: z.enum(['high_tolerance', 'standard', 'visual_only']),
    intended_output: z.enum([
      'cnc_milling',
      '3d_printing',
      'rendering',
      'drawing_permit',
      'animation',
    ]),
    description: z.string().min(1).max(500).optional(),
  })
  .strict();

export type ModelingEngineInput = z.infer<typeof selectModelingEngineSchema>;

export interface ModelingEngineRecommendation {
  recommended_engine: CadKind;
  rationale: string;
  suggested_tools: string[];
}

export function determineModelingEngine(input: ModelingEngineInput): ModelingEngineRecommendation {
  const { domain, precision_required, intended_output } = input;

  if (domain === 'civil') {
    return {
      recommended_engine: 'Civil3D',
      rationale:
        'Civil infrastructure (roads, channels, levees, earthworks) belongs in Civil 3D DWG drawings, where cross-section solids sit alongside survey and corridor data.',
      suggested_tools: [
        'extrude_cross_section',
        'draw_polyline',
        'extrude_rect',
        'boolean_cut',
        'read_scene',
        'export_design',
      ],
    };
  }

  if (domain === 'product' && precision_required !== 'visual_only') {
    return {
      recommended_engine: 'SolidWorks',
      rationale:
        'Product design destined for a SOLIDWORKS-based manufacturing workflow is best delivered as native feature-based SLDPRT parts with STEP exchange files.',
      suggested_tools: [
        'create_box',
        'create_cylinder',
        'extrude_rect',
        'boolean_cut',
        'read_scene',
        'export_design',
      ],
    };
  }

  if (
    domain === 'organic' ||
    domain === 'artistic' ||
    intended_output === 'animation' ||
    intended_output === 'rendering' ||
    precision_required === 'visual_only'
  ) {
    if (domain === 'architectural' && intended_output === 'drawing_permit') {
      return {
        recommended_engine: 'AutoCAD',
        rationale:
          'Architectural documentation and permit drawings require 2D/3D coordinate-aligned drafting, standard layering, and DWG output.',
        suggested_tools: [
          'draw_polyline',
          'draw_circle',
          'create_box',
          'extrude_rect',
          'boolean_cut',
          'read_scene',
          'export_design',
        ],
      };
    }
    if (
      domain === 'mechanical' &&
      (intended_output === 'cnc_milling' || precision_required === 'high_tolerance')
    ) {
      return {
        recommended_engine: 'FreeCAD',
        rationale:
          'Precision mechanical engineering requiring high tolerances or CNC milling demands exact parametric B-Rep solid modeling and CSG booleans.',
        suggested_tools: [
          'create_box',
          'create_cylinder',
          'boolean_cut',
          'fillet',
          'chamfer',
          'read_scene',
          'export_design',
        ],
      };
    }
    return {
      recommended_engine: 'Blender',
      rationale:
        'Organic shapes, artistic designs, ergonomic surfaces, and rendering/animation workflows benefit from quad-dominant subdivision surfaces, procedural displacement, and polygonal sculpting.',
      suggested_tools: [
        'create_blender_mesh',
        'extrude_subdivide_mesh',
        'displace_sculpt_mesh',
        'boolean_blender_mesh',
        'export_blender_scene',
      ],
    };
  }

  if (domain === 'architectural' || intended_output === 'drawing_permit') {
    return {
      recommended_engine: 'AutoCAD',
      rationale:
        'Architectural documentation, building permit drawings, and floor plans require coordinate-aligned drafting, layering, and DWG format compatibility.',
      suggested_tools: [
        'draw_polyline',
        'draw_circle',
        'create_box',
        'extrude_rect',
        'boolean_cut',
        'read_scene',
        'export_design',
      ],
    };
  }

  return {
    recommended_engine: 'FreeCAD',
    rationale:
      'Precision mechanical components, parametric assemblies, and functional parts for CNC milling or 3D printing require exact B-Rep boundary representations and deterministic CSG solid operations.',
    suggested_tools: [
      'create_box',
      'create_cylinder',
      'boolean_cut',
      'fillet',
      'chamfer',
      'read_scene',
      'export_design',
    ],
  };
}
