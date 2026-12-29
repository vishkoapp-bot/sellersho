-- Catalog branch coverage. Mapping keys are stable category IDs, never title keywords.
CREATE TABLE niche_category_roots (
 niche_id varchar(50) NOT NULL, category_id varchar(100) NOT NULL,
 PRIMARY KEY (niche_id,category_id)
);
INSERT INTO niche_category_roots VALUES
 ('niche-smartwatch','cat-dk-6890'), ('niche-powerbank','cat-dk-1272'),
 ('niche-headphone','cat-dk-211'), ('niche-headphone','cat-dk-8172'), ('niche-headphone','cat-dk-25'),
 ('niche-gold18','cat-dk-11133'), ('niche-leather','cat-dk-9888'),
 ('niche-home-appliances','cat-dk-5753'),
 ('niche-skincare','cat-dk-6486'), ('niche-skincare','cat-dk-10158'), ('niche-skincare','cat-dk-10050'),
 ('niche-books','cat-dk-10486'), ('niche-books','cat-dk-5970'), ('niche-books','cat-dk-5916'),
 ('niche-auto','cat-dk-8451'), ('niche-auto','cat-dk-6175'), ('niche-auto','cat-dk-8182'), ('niche-auto','cat-dk-10979'),
 ('niche-mobile-gear','cat-dk-12'), ('niche-women-style','cat-dk-8753'),
 ('niche-men-essentials','cat-dk-8752'), ('niche-kitchen-pro','cat-dk-6226'),
 ('niche-kitchen-pro','cat-dk-8559'), ('niche-kitchen-pro','cat-dk-6254'), ('niche-scent-lab','cat-dk-6162');

CREATE TABLE catalog_topic_history AS
 SELECT p.id AS product_id,p.category_slug,p.title,
 ARRAY(SELECT niche_id FROM product_niches WHERE product_id=p.id ORDER BY niche_id) AS niche_ids FROM products p;

-- Verified legacy records only. Never recategorize by a word in a merchant's title.
UPDATE products p SET category_slug=c.slug FROM (VALUES
 ('prod-coffee-maker','appliances','اسپرسوساز خانگی با بخار شیر','espresso-makers'),
 ('prod-1793551139824','digital','اسپیکر بلوتوثی آوا بوم ضدآب','speaker'),
 ('prod-1793551140169','fashion','تیشرت آستین‌کوتاه مردانه نخی','men-tee-shirts'),
 ('prod-1793551141253','appliances','جاروبرقی سطلی ۲۴۰۰ وات کم‌صدا','vaccum-cleaner'),
 ('prod-smartwatch-fit','digital','ساعت هوشمند فیت پرو با نمایشگر امولد','smart-watch'),
 ('prod-brush-set','beauty','ست براش آرایشی حرفه‌ای ۱۲ تکه','makeup-brush'),
 ('prod-vitamin-serum','beauty','سرم ویتامین C روشن‌کننده پوست','skin-serum'),
 ('demo-kitchen-pro-19','appliances','سرویس لیوان ۶ نفره','cupandmug'),
 ('prod-hair-dryer','appliances','سشوار حرفه‌ای سالنی ۲۲۰۰ وات','hair-drier'),
 ('prod-1793551143893','beauty','شامپو تقویت‌کننده مو ۴۰۰ میل','hair-shampoo'),
 ('prod-1793551140796','fashion','شلوار جین زنانه مام‌استایل','women-jeans'),
 ('prod-1793551141590','appliances','ماشین لباسشویی ۹ کیلویی کم‌مصرف','washing-machines'),
 ('prod-1793377299781','appliances','محصول تست تامین‌کننده ۱ - لیوان سرامیکی','cupandmug'),
 ('prod-1793377299800','digital','محصول تست تامین‌کننده ۳ - هدفون بی‌سیم','headphone'),
 ('prod-1793551139211','digital','هدفون بی‌سیم آوا پرو با نویزکنسلینگ','headphone'),
 ('prod-earbuds-pro','digital','هندزفری بلوتوثی پرو با نویزکنسلینگ','headphone'),
 ('demo-mobile-gear-19','digital','پاوربانک مگ‌سیف ۵۰۰۰','power-bank'),
 ('prod-1793551143363','beauty','کرم مرطوب‌کننده صورت ۵۰ میل','moisturizing-cream'),
 ('demo-mobile-gear-20','digital','کیت لنز موبایل ۳تایی','mobile-accessories'),
 ('demo-mobile-gear-02','digital','گلس سرامیکی ضدضربه','cell-phone-screen-guard')
) m(id,old_slug,title,new_slug) JOIN categories c ON c.slug=m.new_slug AND c.is_active
WHERE p.id=m.id AND p.category_slug=m.old_slug AND p.title=m.title;

-- Run after importing new branches as well as on existing catalogs.
CREATE FUNCTION refresh_catalog_topics() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 WITH RECURSIVE tree AS (
  SELECT id,parent_id,slug,slug AS top_slug,0 AS depth FROM categories WHERE is_active AND parent_id IS NULL
  UNION ALL SELECT c.id,c.parent_id,c.slug,t.top_slug,t.depth+1 FROM categories c JOIN tree t ON t.id=c.parent_id WHERE c.is_active
 ), mapped AS (
  SELECT r.niche_id,min(t.top_slug) AS slug FROM niche_category_roots r JOIN tree t ON t.id=r.category_id GROUP BY 1
 )
 UPDATE niches n SET category_slug=m.slug FROM mapped m WHERE n.id=m.niche_id AND n.category_slug IS DISTINCT FROM m.slug;

 -- A topic per active second level, plus the root for directly classified goods.
 WITH branches AS (
  SELECT c.id,c.title,coalesce(p.slug,c.slug) AS root,'branch-'||md5(c.id) AS key
  FROM categories c LEFT JOIN categories p ON p.id=c.parent_id
  WHERE c.is_active AND p.parent_id IS NULL AND (c.parent_id IS NULL OR p.is_active)
  AND c.title NOT LIKE '%اقساط%' AND NOT EXISTS (
   SELECT 1 FROM niche_category_roots r JOIN niches n ON n.id=r.niche_id WHERE r.category_id=c.id AND r.niche_id NOT LIKE 'branch-%')
 ), generated AS (
  INSERT INTO niches(id,title,slug,category_slug)
  SELECT key,substr(title,1,100),key,root FROM branches
  ON CONFLICT(id) DO UPDATE SET category_slug=excluded.category_slug,title=excluded.title RETURNING id
 )
 INSERT INTO niche_category_roots SELECT g.id,b.id FROM generated g JOIN branches b ON g.id=b.key ON CONFLICT DO NOTHING;
END $$;
UPDATE niches SET title='زیورآلات طلا' WHERE id='niche-gold18';
UPDATE niches SET title='کیف چرمی دست‌دوز' WHERE id='niche-leather';
SELECT refresh_catalog_topics();

-- Keep the closest mapped branch, including ties. Ancestor filters expand
-- the branch tree separately. Never infer all sibling topics from a parent.
CREATE VIEW catalog_topic_matches AS
 WITH RECURSIVE tree AS (
  SELECT id,slug,ARRAY[id::text] AS path FROM categories WHERE parent_id IS NULL AND is_active
  UNION ALL SELECT c.id,c.slug,t.path||c.id::text FROM categories c JOIN tree t ON c.parent_id=t.id WHERE c.is_active
 ), candidates AS (
  SELECT t.slug,r.niche_id,dense_rank() OVER (PARTITION BY t.id ORDER BY array_position(t.path,r.category_id::text) DESC) AS priority
  FROM tree t JOIN niche_category_roots r ON r.category_id=ANY(t.path) JOIN niches n ON n.id=r.niche_id
 )
 SELECT slug,niche_id FROM candidates WHERE priority=1;

DELETE FROM product_niches pn USING products p,niche_category_roots r
 WHERE pn.product_id=p.id AND pn.niche_id=r.niche_id
 AND EXISTS(SELECT 1 FROM catalog_topic_matches m WHERE m.slug=p.category_slug);
INSERT INTO product_niches(product_id,niche_id)
 SELECT p.id,m.niche_id FROM products p JOIN catalog_topic_matches m ON m.slug=p.category_slug
 ON CONFLICT DO NOTHING;

-- Importers insert central products without going through supplier review.
-- Follow only the new product's parent chain; do not walk the whole catalog per insert.
CREATE FUNCTION link_imported_product_topic() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.supplier_id IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.category_slug IS NOT DISTINCT FROM OLD.category_slug THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  DELETE FROM product_niches WHERE product_id=NEW.id;
 END IF;
 INSERT INTO product_niches(product_id,niche_id)
 WITH RECURSIVE path AS (
   SELECT id,parent_id,ARRAY[id::text] AS visited FROM categories WHERE slug=NEW.category_slug AND is_active
   UNION ALL
   SELECT c.id,c.parent_id,p.visited||c.id::text FROM path p JOIN categories c ON c.id=p.parent_id
    WHERE c.is_active AND NOT c.id=ANY(p.visited)
 ), closest AS (
   SELECT n.id,dense_rank() OVER(ORDER BY cardinality(p.visited)) AS priority FROM path p
   JOIN niche_category_roots r ON r.category_id=p.id JOIN niches n ON n.id=r.niche_id
   WHERE EXISTS(SELECT FROM path WHERE parent_id IS NULL)
 )
 SELECT NEW.id,id FROM closest WHERE priority=1 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER central_product_topic AFTER INSERT OR UPDATE OF category_slug ON products
 FOR EACH ROW EXECUTE FUNCTION link_imported_product_topic();

ALTER TABLE pending_approvals DROP CONSTRAINT pending_approvals_entity_type_check;
ALTER TABLE pending_approvals ADD CONSTRAINT pending_approvals_entity_type_check
 CHECK (entity_type IN ('store_name','store_slug','custom_domain','proposed_product','payout','warranty_property','product_gallery_update','product_variant_create','product_variant_create_bulk','product_addon','product_amendment','brand_request'));

CREATE FUNCTION catalog_brand_key(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT lower(regexp_replace(translate($1,'يك٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','یک01234567890123456789'),'[[:space:]‌‍ـ]+','','g'))
$$;
CREATE TABLE supplier_brand_requests (
 id varchar(50) PRIMARY KEY REFERENCES pending_approvals(id),
 brand_number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
 supplier_id varchar(50) NOT NULL REFERENCES suppliers(id),
 name varchar(100) NOT NULL CHECK(catalog_brand_key(name)<>''),
 name_key text GENERATED ALWAYS AS (catalog_brand_key(name)) STORED,
 origin text NOT NULL CHECK(origin IN ('iran','foreign')),
 relation text NOT NULL CHECK(relation IN ('owner','agent','public')),
 shared boolean NOT NULL,
 website text NOT NULL,
 description text NOT NULL,
 document_type text,
 document bytea,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 CHECK (relation <> 'public' OR shared),
 CHECK (relation = 'public' OR (document IS NOT NULL AND document_type IS NOT NULL AND octet_length(document) BETWEEN 1 AND 5242880))
);
CREATE UNIQUE INDEX supplier_brands_reserved ON supplier_brand_requests(name_key) WHERE status IN ('pending','approved');
CREATE INDEX supplier_brands_owner ON supplier_brand_requests(supplier_id);
