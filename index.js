import { Client } from 'pg';
import { program } from 'commander';
import 'dotenv/config';

const client = new Client({
	host: process.env.DB_HOST, 
	user: process.env.DB_USER,
	password: process.env.DB_PASSWORD,
	database: process.env.DB_NAME,
});

program
	.name('hsql')
	.description('PostgreSQL command line interface')
	.version('1.0.0');

program.command('desc')
	.description('Describe database/table structure')
	.argument('[table]',
		'table to describe, if omit — shows database structure')
	.action(async (table) => {
		try {
			await client.connect();
			if (!table) {
				const result = await client.query(
					`SELECT
						tablename AS table_name
					FROM
						pg_tables
					WHERE
						schemaname = 'public'`,
				);
				console.table(result.rows);
			} else {
				const result = await client.query(
					`SELECT
						column_name,
						data_type,
						character_maximum_length,
						is_nullable,
						column_default
					FROM
						information_schema.columns
					WHERE
						table_name = $1`,
					[table],
				);

				if (result.rows.length === 0) {
					console.error(`error: relation "${table}" does not exist`);
					process.exit(1);
				};

				console.table(result.rows);
			};
		} catch (err) {
			if (err.code === 'ECONNREFUSED')
				console.error('error: cannot connect to database');
			else
				console.error(`error: ${err.message}`);
			process.exit(1);
		} finally {
			await client.end();
		};
	});

program.command('query')
	.description('Make a custom query')
	.argument('<query>', 'Query to make')
	.action(async (query) => {
		try {
			await client.connect();
			const firstWord = query.toLowerCase().split(' ').at(0);
			const result = await client.query(query);
			if (firstWord === 'select')
				console.table(result.rows);
			else
				console.log(
					`${result.command} ${result.oid} ${result.rowCount}`
				);
		} catch (err) {
			if (err.code === 'ECONNREFUSED')
				console.error('error: cannot connect to database');
			else
				console.error(`error: ${err.message}`);
			process.exit(1);
		} finally {
			await client.end();
		};
	});

program.parse();
