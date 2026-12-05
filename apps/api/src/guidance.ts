import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { GUIDANCE_RESOURCES, SERVER_INSTRUCTIONS } from './guidance/documents.js';
import {
  DESIGN_DOMAINS,
  determineModelingEngine,
  selectModelingEngineSchema,
} from './guidance/engine-selector.js';

export { SERVER_INSTRUCTIONS, selectModelingEngineSchema, determineModelingEngine };

const designBriefArgs = {
  goal: z.string().min(1).max(2000),
  domain: z.enum(DESIGN_DOMAINS).optional(),
  constraints: z.string().max(2000).optional(),
};

const designReviewArgs = {
  documentId: z.uuid(),
};

/** Registers the expert-design-guidance resources and prompts (spec expert-design-guidance). */
export function registerGuidance(server: McpServer) {
  for (const resource of GUIDANCE_RESOURCES) {
    server.registerResource(
      resource.name,
      resource.uri,
      { title: resource.title, mimeType: 'text/markdown' },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: resource.text }],
      }),
    );
  }

  server.registerTool(
    'select_modeling_engine',
    {
      description:
        'Select the optimal CAD or 3D modeling engine (FreeCAD, AutoCAD, Civil 3D, SOLIDWORKS, or Blender) based on domain, precision, and intended manufacturing output.',
      inputSchema: selectModelingEngineSchema,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const recommendation = determineModelingEngine(args);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(recommendation, null, 2),
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'design_brief',
    {
      title: 'Design brief',
      description: 'Elicit design intent and produce a parametric plan expressed as tool calls.',
      argsSchema: designBriefArgs,
    },
    async ({ goal, domain, constraints }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              `Goal: ${goal}`,
              `Domain: ${domain ?? 'unspecified'}`,
              `Constraints: ${constraints ?? 'none stated'}`,
              '',
              'Ask the user for any missing intent, then produce a parametric plan expressed only as an ordered sequence of the available tools, for example: call create_box with length 40, width 25, height 10, then call boolean_cut with the base and tool set to the resulting objects.',
              'Confirm every dimension with the user before calling any mutating tool.',
              'Call read_scene first if this plan continues an existing design, and only reference object names it returns.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'design_review',
    {
      title: 'Design review',
      description:
        'Read a design and check it against tolerance, fit, and manufacturability guidance.',
      argsSchema: designReviewArgs,
    },
    async ({ documentId }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              `Review the design at documentId ${documentId}.`,
              'Call read_scene first to inspect the current geometry and object names.',
              'Check every dimension against the tolerance, fit, and manufacturability guidance in cadgpt://guidance/units-tolerances and cadgpt://guidance/mechanical or cadgpt://guidance/architectural.',
              'Report every issue found before proposing or making any change.',
              'Any follow-up modification still requires confirming dimensions with the user before calling a mutating tool, following the confirm-before-mutating rule.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
