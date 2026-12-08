-- Labour autofill (spec 2026-12-08-labour-autofill-design.md): rows the server wrote into the
-- docket's LABOUR table, [{ version, index, row }], newest last, so Edit Docket can merge them.
ALTER TABLE virtual_dockets ADD COLUMN labour_fills TEXT NOT NULL DEFAULT '[]';
