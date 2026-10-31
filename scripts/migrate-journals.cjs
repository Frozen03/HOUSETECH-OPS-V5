// Dry run by default. Use --apply to save; an exact original and report are backed up first.
const fs=require('fs'),path=require('path');
const {loadAndMigrateJobs}=require('../server/journal-migration');
const fileArg=process.argv.indexOf('--file');
const file=path.resolve(fileArg>=0?process.argv[fileArg+1]:path.join(__dirname,'../server/data/jobs.json'));
const projectsFile=path.join(path.dirname(file),'projects.json');
const projects=fs.existsSync(projectsFile)?JSON.parse(fs.readFileSync(projectsFile,'utf8').replace(/^\uFEFF/,'')):[];
const result=loadAndMigrateJobs(file,projects,{apply:process.argv.includes('--apply')});
console.log(JSON.stringify({applied:process.argv.includes('--apply'),changed:result.changed,...result.report},null,2));
