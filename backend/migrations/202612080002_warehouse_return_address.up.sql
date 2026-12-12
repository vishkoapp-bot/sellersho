ALTER TABLE warehouses
    ADD COLUMN return_address text NOT NULL DEFAULT '',
    ADD COLUMN return_postal_code varchar(10) NOT NULL DEFAULT '';
