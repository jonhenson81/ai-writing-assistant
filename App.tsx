import React,{useEffect,useState} from "react";
import {ActivityIndicator,Alert,Modal,Platform,Pressable,SafeAreaView,ScrollView,StatusBar,StyleSheet,Text,TextInput,View} from "react-native";
import {SQLiteProvider,useSQLiteContext} from "expo-sqlite";
import type {SQLiteDatabase} from "expo-sqlite";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import {Directory,File,FileMode,Paths} from "expo-file-system";
import {LocalModelSession} from "./src/ai-core/local-model";
import {generateStoryBlueprint,generateChapterDraft,reviseBookSections,reviewManuscriptContinuity,compareText} from "./src/ai-core/pipeline";
import type {StoryBlueprint} from "./src/ai-core/types";
type Book={id:number;title:string;genre:string;manuscript:string};
type Character={id:number;book_id:number;name:string;role:string;goal:string;conflict:string;arc:string};
const C={bg:"#0D0B14",panel:"#171321",line:"#332943",purple:"#A879FF",button:"#7446C8",text:"#F6F1FF",muted:"#A99EB8",green:"#78D6B0"};
const wc=(v:string)=>v.trim()?v.trim().split(/\s+/).length:0;
async function migrate(db:SQLiteDatabase){await db.execAsync(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS books(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,genre TEXT NOT NULL DEFAULT '',manuscript TEXT NOT NULL DEFAULT '',updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS chapters(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS characters(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL DEFAULT '',goal TEXT NOT NULL DEFAULT '',conflict TEXT NOT NULL DEFAULT '',arc TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS book_briefs(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL UNIQUE,brief_json TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ai_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER,speaker TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS local_models(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT NOT NULL,uri TEXT NOT NULL,size_bytes INTEGER NOT NULL,added_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS manuscript_versions(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,label TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS story_blueprints(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL UNIQUE,blueprint_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS generation_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,job_type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',input_json TEXT NOT NULL,output_json TEXT,error TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS chapter_drafts(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,chapter_number INTEGER NOT NULL,title TEXT NOT NULL DEFAULT '',body TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'draft',version INTEGER NOT NULL DEFAULT 1,word_count INTEGER NOT NULL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(book_id,chapter_number,version));
CREATE TABLE IF NOT EXISTS revision_candidates(id INTEGER PRIMARY KEY AUTOINCREMENT,book_id INTEGER NOT NULL,label TEXT NOT NULL,scope TEXT NOT NULL,request TEXT NOT NULL,base_version_id INTEGER,candidate_content TEXT NOT NULL,change_summary TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',created_at TEXT DEFAULT CURRENT_TIMESTAMP,reviewed_at TEXT);
CREATE INDEX IF NOT EXISTS idx_ai_messages_book ON ai_messages(book_id,id);
CREATE INDEX IF NOT EXISTS idx_chapter_drafts_book ON chapter_drafts(book_id,chapter_number,version);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_book ON generation_jobs(book_id,id);

`);
 const columns=await db.getAllAsync<{name:string}>("PRAGMA table_info(characters)");
 const existing=new Set(columns.map(column=>column.name));
 if(!existing.has("goal"))await db.execAsync("ALTER TABLE characters ADD COLUMN goal TEXT NOT NULL DEFAULT ''");
 if(!existing.has("conflict"))await db.execAsync("ALTER TABLE characters ADD COLUMN conflict TEXT NOT NULL DEFAULT ''");
 if(!existing.has("arc"))await db.execAsync("ALTER TABLE characters ADD COLUMN arc TEXT NOT NULL DEFAULT ''");
}
export default function App(){return <SQLiteProvider databaseName="twizted-studio.db" onInit={migrate}><Studio/></SQLiteProvider>;}
function Studio(){
 const db=useSQLiteContext(),[tab,setTab]=useState("Home"),[books,setBooks]=useState<Book[]>([]),[people,setPeople]=useState<Character[]>([]),[active,setActive]=useState<Book|null>(null),[busy,setBusy]=useState(true);
 const [model,setModel]=useState<{name:string;uri:string;size_bytes:number}|null>(null),[modelBusy,setModelBusy]=useState(false),[gpuLayers,setGpuLayers]=useState(0),[generating,setGenerating]=useState(false),[generationProgress,setGenerationProgress]=useState(""),[blueprint,setBlueprint]=useState<StoryBlueprint|null>(null),[chapterDrafts,setChapterDrafts]=useState<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}[]>([]),[revisionRequest,setRevisionRequest]=useState(""),[candidate,setCandidate]=useState<{id:number;content:string;summary:string;baseContent:string}|null>(null),[candidateExpanded,setCandidateExpanded]=useState(false),[continuityReview,setContinuityReview]=useState<{findings:{severity:string;category:string;chapters:number[];evidence:string;explanation:string;suggestedCheck:string}[];consistentDetails:string[];reviewLimitations:string[]}|null>(null),[versions,setVersions]=useState<{id:number;label:string;created_at:string;content:string}[]>([]),[editingChapter,setEditingChapter]=useState<number|null>(null),[editingTitle,setEditingTitle]=useState(""),[editingBody,setEditingBody]=useState("");
 const localModel=React.useMemo(()=>new LocalModelSession(),[]);
 const [modal,setModal]=useState(false),[personModal,setPersonModal]=useState(false),[editingPersonId,setEditingPersonId]=useState<number|null>(null),[personGoal,setPersonGoal]=useState(""),[personConflict,setPersonConflict]=useState(""),[personArc,setPersonArc]=useState(""),[title,setTitle]=useState(""),[genre,setGenre]=useState(""),[draft,setDraft]=useState(""),[person,setPerson]=useState(""),[role,setRole]=useState("");
 const [briefTitle,setBriefTitle]=useState(""),[briefGenre,setBriefGenre]=useState("Fantasy"),[briefChapters,setBriefChapters]=useState("30"),[briefWords,setBriefWords]=useState("2300"),[briefPremise,setBriefPremise]=useState(""),[briefTone,setBriefTone]=useState("Cinematic"),[briefPOV,setBriefPOV]=useState("Third person"),[briefAudience,setBriefAudience]=useState("Adult"),[briefThemes,setBriefThemes]=useState(""),[briefSetting,setBriefSetting]=useState(""),[briefCast,setBriefCast]=useState(""),[briefEnding,setBriefEnding]=useState(""),[briefBoundaries,setBriefBoundaries]=useState(""),[chatText,setChatText]=useState(""),[chatMessages,setChatMessages]=useState<{speaker:string;content:string}[]>([]);
 async function refresh(){setBooks(await db.getAllAsync<Book>("SELECT * FROM books ORDER BY id DESC"));setPeople(await db.getAllAsync<Character>("SELECT * FROM characters ORDER BY id DESC"));setModel(await db.getFirstAsync<{name:string;uri:string;size_bytes:number}>("SELECT name,uri,size_bytes FROM local_models WHERE id=1"));setBusy(false);}
 useEffect(()=>{refresh().catch(()=>setBusy(false));return ()=>{void localModel.unload();};},[localModel]);
 async function createBook(){if(!title.trim())return Alert.alert("Title required","Enter a working title.");await db.runAsync("INSERT INTO books(title,genre) VALUES(?,?)",title.trim(),genre.trim());setTitle("");setGenre("");setModal(false);await refresh();setTab("Library");}
 async function openBook(b:Book){if(generating)return Alert.alert("Generation in progress","Let the current chapter finish saving before switching books.");setActive(b);setDraft(b.manuscript);const history=await db.getAllAsync<{speaker:string;content:string}>("SELECT speaker,content FROM ai_messages WHERE book_id=? ORDER BY id",b.id);setChatMessages(history);const saved=await db.getFirstAsync<{blueprint_json:string}>("SELECT blueprint_json FROM story_blueprints WHERE book_id=?",b.id);setBlueprint(saved?JSON.parse(saved.blueprint_json) as StoryBlueprint:null);setChapterDrafts(await db.getAllAsync<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}>("SELECT d.chapter_number,d.title,d.body,d.word_count,d.status,d.version FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",b.id));const pending=await db.getFirstAsync<{id:number;candidate_content:string;change_summary:string;base_content:string}>("SELECT rc.id,rc.candidate_content,rc.change_summary,COALESCE(mv.content,'') AS base_content FROM revision_candidates rc LEFT JOIN manuscript_versions mv ON mv.id=rc.base_version_id WHERE rc.book_id=? AND rc.status='pending' ORDER BY rc.id DESC LIMIT 1",b.id);setCandidate(pending?{id:pending.id,content:pending.candidate_content,summary:pending.change_summary,baseContent:pending.base_content}:null);setCandidateExpanded(false);setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",b.id));setTab("Editor");}
 async function exportManuscript(){
  if(!active)return Alert.alert("Open a book first","Choose a book before exporting its manuscript.");
  if(!draft.trim())return Alert.alert("Nothing to export","Add manuscript text or approve your chapter drafts before exporting.");
  try{
   const slug=active.title.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"manuscript";
   const file=new File(Paths.cache,slug+"-"+Date.now()+".md");
   file.create({overwrite:true});
   const content="# "+active.title+"\n\n"+(active.genre?"**Genre:** "+active.genre+"\n\n":"")+draft.trim()+"\n";
   await file.write(content);
   if(!(await Sharing.isAvailableAsync()))throw new Error("File sharing is not available on this device.");
   await Sharing.shareAsync(file.uri,{mimeType:"text/markdown",dialogTitle:"Export "+active.title});
  }catch(error){Alert.alert("Export failed",error instanceof Error?error.message:"Could not prepare the manuscript file.");}
 }
 async function importManuscript(){
  if(!active)return Alert.alert("Open a book first","Choose a book before importing manuscript text.");
  try{
   const picked=await DocumentPicker.getDocumentAsync({type:"text/*",copyToCacheDirectory:true});
   if(picked.canceled)return;
   const imported=await new File(picked.assets[0].uri).text();
   if(!imported.trim())return Alert.alert("File is empty","Choose a text or Markdown file containing manuscript content.");
   if(draft.trim())await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Before manuscript import",draft);
   await db.runAsync("UPDATE books SET manuscript=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",imported,active.id);
   setDraft(imported);setActive({...active,manuscript:imported});setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));await refresh();
   Alert.alert("Manuscript imported","The imported text is saved to this book. Previous content remains in version history.");
  }catch(error){Alert.alert("Import failed",error instanceof Error?error.message:"Could not read the selected manuscript file.");}
 }
 async function save(){if(!active)return;if(active.manuscript!==draft)await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Before manual save",active.manuscript);await db.runAsync("UPDATE books SET manuscript=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",draft,active.id);setActive({...active,manuscript:draft});setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));await refresh();Alert.alert("Saved","Your draft is saved on this device.");}
 function beginAddPerson(){setEditingPersonId(null);setPerson("");setRole("");setPersonGoal("");setPersonConflict("");setPersonArc("");setPersonModal(true);}
 function closePersonModal(){setPersonModal(false);setEditingPersonId(null);setPerson("");setRole("");setPersonGoal("");setPersonConflict("");setPersonArc("");}
 function beginPersonEdit(p:Character){setEditingPersonId(p.id);setPerson(p.name);setRole(p.role);setPersonGoal(p.goal);setPersonConflict(p.conflict);setPersonArc(p.arc);setPersonModal(true);}
 async function addPerson(){if(!active)return Alert.alert("Choose a book","Open a book first.");if(!person.trim())return;if(editingPersonId!==null)await db.runAsync("UPDATE characters SET name=?,role=?,goal=?,conflict=?,arc=? WHERE id=? AND book_id=?",person.trim(),role.trim(),personGoal.trim(),personConflict.trim(),personArc.trim(),editingPersonId,active.id);else await db.runAsync("INSERT INTO characters(book_id,name,role,goal,conflict,arc) VALUES(?,?,?,?,?,?)",active.id,person.trim(),role.trim(),personGoal.trim(),personConflict.trim(),personArc.trim());setPerson("");setRole("");setPersonGoal("");setPersonConflict("");setPersonArc("");setEditingPersonId(null);setPersonModal(false);await refresh();}
 async function saveBookBrief(){if(!briefTitle.trim()||!briefPremise.trim())return Alert.alert("A little more detail","Enter a working title and a story premise.");const result=await db.runAsync("INSERT INTO books(title,genre) VALUES(?,?)",briefTitle.trim(),briefGenre.trim());const bookId=Number(result.lastInsertRowId);const cast=briefCast.split("\n").map(line=>line.trim()).filter(Boolean).map(line=>{const parts=line.split("—").map(part=>part.trim());return {name:parts[0]??"",role:parts[1]??"",description:parts.slice(2).join(" — ")};}).filter(person=>person.name);
 const brief={title:briefTitle.trim(),genre:briefGenre,chapterCount:Number(briefChapters)||1,wordsPerChapter:Number(briefWords)||2300,premise:briefPremise,tone:briefTone,pointOfView:briefPOV,audience:briefAudience,themes:briefThemes.split(",").map(item=>item.trim()).filter(Boolean),setting:briefSetting.trim(),cast,endingPreference:briefEnding.trim(),contentBoundaries:briefBoundaries.split("\n").map(item=>item.trim()).filter(Boolean)};await db.runAsync("INSERT INTO book_briefs(book_id,brief_json) VALUES(?,?)",bookId,JSON.stringify(brief));setActive({id:bookId,title:brief.title,genre:brief.genre,manuscript:""});setBlueprint(null);setChapterDrafts([]);setChatMessages([]);await refresh();Alert.alert("Book brief saved","The project and AI creation brief are saved locally. Connect a local language model to generate the outline and manuscript.");setTab("AI Core");}
 async function sendAiMessage(){
  const message=chatText.trim();if(!message||generating)return;
  if(!active)return Alert.alert("Open a book first","Open a project so this conversation stays attached to the correct book.");
  await db.runAsync("INSERT INTO ai_messages(book_id,speaker,content) VALUES(?,?,?)",active.id,"user",message);
  const history=[...chatMessages,{speaker:"user",content:message}];
  setChatMessages(history);setChatText("");
  if(!model){Alert.alert("Local model not selected","Your message is saved. Add a GGUF model in Settings to enable real offline AI responses.");return;}
  setGenerating(true);
  try{
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const briefRow=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   const briefContext=briefRow?.brief_json?briefRow.brief_json.slice(0,2500):"No AI creation brief saved.";
   const canonPeople=await db.getAllAsync<{name:string;role:string;goal:string;conflict:string;arc:string}>("SELECT name,role,goal,conflict,arc FROM characters WHERE book_id=? ORDER BY name LIMIT 12",active.id);
   const compactPeople=canonPeople.map(person=>({name:person.name,role:person.role.slice(0,100),goal:person.goal.slice(0,140),conflict:person.conflict.slice(0,140),arc:person.arc.slice(0,140)}));
   const blueprintContext=blueprint?JSON.stringify({logline:blueprint.logline.slice(0,400),themes:blueprint.themes.slice(0,10),characters:blueprint.characters.slice(0,8),centralConflict:blueprint.centralConflict.slice(0,400),plotArcs:blueprint.plotArcs.slice(0,5),continuityConstraints:blueprint.continuityConstraints.slice(0,10),chapters:blueprint.chapters.slice(0,10).map(ch=>({number:ch.number,title:ch.workingTitle,purpose:ch.purpose.slice(0,180),beats:ch.beats.slice(0,3)}))}).slice(0,2800):"No saved story blueprint yet.";
   const recentHistory=history.slice(-6).map(m=>({role:(m.speaker==="assistant"?"assistant":"user") as "assistant"|"user",content:m.content.slice(-600)}));
   const prompt=[{role:"system" as const,content:"You are AI Core, a careful book-development partner inside Twizted Studio. Help the writer develop this specific book, preserve established canon, ask concise clarifying questions when necessary, and never claim to have changed manuscript files unless asked and the app actually saves a proposed revision.\nBOOK: "+active.title+"\nGENRE: "+active.genre+"\nBRIEF: "+briefContext+"\nSTORY BIBLE: "+JSON.stringify(compactPeople)+"\nSTORY BLUEPRINT: "+blueprintContext+"\nCURRENT MANUSCRIPT EXCERPT: "+draft.slice(-3000)},...recentHistory];
   let streamed="";
   const result=await localModel.chat(prompt,{maxTokens:700,temperature:0.7,onToken:(token)=>{streamed+=token;setChatMessages([...history,{speaker:"assistant",content:streamed}]);}});
   const answer=result.text.trim()||"I couldn't produce a response. Try again with a shorter request.";
   await db.runAsync("INSERT INTO ai_messages(book_id,speaker,content) VALUES(?,?,?)",active.id,"assistant",answer);
   setChatMessages(old=>old.length>0&&old[old.length-1].speaker==="assistant"?[...old.slice(0,-1),{speaker:"assistant",content:answer}]:[...old,{speaker:"assistant",content:answer}]);
  }catch(error){setChatMessages(history);Alert.alert("AI Core could not respond",error instanceof Error?error.message:"The local model failed to load or generate.");}
  finally{setGenerating(false);}
 }
 async function generateBlueprint(){
  if(!active)return Alert.alert("Choose a book","Save a book brief first.");
  if(!model)return Alert.alert("Local model required","Import a GGUF model in Settings before generating a real story blueprint.");
  if(generating)return;setGenerating(true);
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   if(!row)throw new Error("This project has no AI creation brief. Create it from the AI Core brief first.");
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const next=await generateStoryBlueprint(localModel,JSON.parse(row.brief_json));
   await db.runAsync("INSERT OR REPLACE INTO story_blueprints(book_id,blueprint_json,status,revision,updated_at) VALUES(?,?,'proposed',COALESCE((SELECT revision+1 FROM story_blueprints WHERE book_id=?),1),CURRENT_TIMESTAMP)",active.id,JSON.stringify(next),active.id);
   for(const character of next.characters){
    if(!character.name.trim())continue;
    const existing=await db.getFirstAsync<{id:number}>("SELECT id FROM characters WHERE book_id=? AND name=? COLLATE NOCASE",active.id,character.name.trim());
    if(existing)await db.runAsync("UPDATE characters SET role=CASE WHEN TRIM(role)='' THEN ? ELSE role END,goal=CASE WHEN TRIM(goal)='' THEN ? ELSE goal END,conflict=CASE WHEN TRIM(conflict)='' THEN ? ELSE conflict END,arc=CASE WHEN TRIM(arc)='' THEN ? ELSE arc END WHERE id=?",character.role,character.goal,character.conflict,character.arc,existing.id);
    else await db.runAsync("INSERT INTO characters(book_id,name,role,goal,conflict,arc) VALUES(?,?,?,?,?,?)",active.id,character.name.trim(),character.role,character.goal,character.conflict,character.arc);
   }
   await refresh();
   setBlueprint(next);Alert.alert("Story blueprint created",next.chapters.length+" chapter outlines are saved for review. The manuscript has not been generated or changed.");
  }catch(error){Alert.alert("Blueprint generation failed",error instanceof Error?error.message:"The local model could not complete the outline.");}
  finally{setGenerating(false);}
 }
 async function draftNextChapter(){
  if(!active||!blueprint)return Alert.alert("Story blueprint required","Generate and save the story blueprint before drafting chapters.");
  if(!model)return Alert.alert("Local model required","Import a GGUF model in Settings first.");
  if(generating)return;setGenerating(true);
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   if(!row)throw new Error("The book brief is missing.");
   const brief=JSON.parse(row.brief_json);
   const saved=await db.getAllAsync<{chapter_number:number;body:string}>("SELECT chapter_number,body FROM chapter_drafts WHERE book_id=? ORDER BY chapter_number,version DESC",active.id);
   const completed=new Set(saved.map(item=>item.chapter_number));
   const next=blueprint.chapters.find(item=>!completed.has(item.number));
   if(!next)return Alert.alert("All chapters drafted","Every outlined chapter already has a draft. Review them before generating another version.");
   const previous=[...saved].sort((a,b)=>b.chapter_number-a.chapter_number)[0]?.body??"";
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const result=await generateChapterDraft(localModel,brief,blueprint,next.number,previous);
   const version=await db.getFirstAsync<{v:number}>("SELECT COALESCE(MAX(version),0)+1 AS v FROM chapter_drafts WHERE book_id=? AND chapter_number=?",active.id,next.number);
   await db.runAsync("INSERT INTO chapter_drafts(book_id,chapter_number,title,body,status,version,word_count) VALUES(?,?,?,?,?,?,?)",active.id,next.number,result.title,result.body,"draft",version?.v??1,result.wordCount);
   setChapterDrafts(await db.getAllAsync<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}>("SELECT d.chapter_number,d.title,d.body,d.word_count,d.status,d.version FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id));
   Alert.alert("Chapter draft saved",`Chapter ${next.number} contains ${result.wordCount.toLocaleString()} words. ${result.meetsTarget?"It is close to the requested length.":"It is below the target and should be expanded during review."} It remains a separate draft and has not replaced the manuscript.`);
  }catch(error){Alert.alert("Chapter drafting failed",error instanceof Error?error.message:"The local model could not complete this chapter.");}
  finally{setGenerating(false);}
 }
 async function draftRemainingChapters(){
  if(!active||!blueprint)return Alert.alert("Story blueprint required","Generate and save the story blueprint before drafting the book.");
  if(!model)return Alert.alert("Local model required","Import a GGUF model in Settings first.");
  if(generating)return;
  setGenerating(true);let completed=0;let currentNumber=0;
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   if(!row)throw new Error("The book brief is missing.");
   const brief=JSON.parse(row.brief_json);
   const saved=await db.getAllAsync<{chapter_number:number}>("SELECT chapter_number FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number)",active.id);
   const completedNumbers=new Set(saved.map(item=>item.chapter_number));
   const remaining=blueprint.chapters.filter(ch=>!completedNumbers.has(ch.number));
   if(!remaining.length){Alert.alert("Book drafts complete","Every outlined chapter already has a saved draft.");return;}
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   for(let index=0;index<remaining.length;index++){
    const chapter=remaining[index];currentNumber=chapter.number;
    setGenerationProgress("Drafting chapter "+chapter.number+" ("+(index+1)+"/"+remaining.length+")");
    const previous=chapter.number>1?await db.getFirstAsync<{body:string}>("SELECT body FROM chapter_drafts WHERE book_id=? AND chapter_number=? ORDER BY version DESC LIMIT 1",active.id,chapter.number-1):null;
    const result=await generateChapterDraft(localModel,brief,blueprint,chapter.number,previous?.body??"");
    const version=await db.getFirstAsync<{v:number}>("SELECT COALESCE(MAX(version),0)+1 AS v FROM chapter_drafts WHERE book_id=? AND chapter_number=?",active.id,chapter.number);
    await db.runAsync("INSERT INTO chapter_drafts(book_id,chapter_number,title,body,status,version,word_count) VALUES(?,?,?,?,?,?,?)",active.id,chapter.number,result.title,result.body,"draft",version?.v??1,result.wordCount);
    completed++;
    setChapterDrafts(await db.getAllAsync<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}>("SELECT d.chapter_number,d.title,d.body,d.word_count,d.status,d.version FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id));
   }
   Alert.alert("Book drafting complete",completed+" chapter(s) were drafted and saved separately. Review and approve them to assemble the manuscript.");
  }catch(error){Alert.alert("Book drafting paused",completed+" chapter(s) were saved. "+(currentNumber?"Chapter "+currentNumber+" could not be completed. ":"")+(error instanceof Error?error.message:"The local model stopped unexpectedly."));}
  finally{setGenerating(false);setGenerationProgress("");}
 }
 async function beginChapterEdit(ch:{chapter_number:number;title:string;body:string}){setEditingChapter(ch.chapter_number);setEditingTitle(ch.title);setEditingBody(ch.body);}
 async function saveChapterEdit(){
  if(!active||editingChapter===null)return;
  if(!editingBody.trim())return Alert.alert("Chapter is empty","Keep the chapter text or cancel the edit.");
  const version=await db.getFirstAsync<{v:number}>("SELECT COALESCE(MAX(version),0)+1 AS v FROM chapter_drafts WHERE book_id=? AND chapter_number=?",active.id,editingChapter);
  await db.runAsync("INSERT INTO chapter_drafts(book_id,chapter_number,title,body,status,version,word_count) VALUES(?,?,?,?,?,?,?)",active.id,editingChapter,editingTitle.trim()||("Chapter "+editingChapter),editingBody.trim(),"edited",version?.v??1,wc(editingBody));
  setChapterDrafts(await db.getAllAsync<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}>("SELECT d.chapter_number,d.title,d.body,d.word_count,d.status,d.version FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id));
  setEditingChapter(null);Alert.alert("Chapter saved","A new chapter version was saved. The previous draft and manuscript remain unchanged.");
 }
 async function regenerateChapter(chapterNumber:number){
  if(!active||!blueprint)return;
  if(!model)return Alert.alert("Local model required","Import a GGUF model before regenerating a chapter.");
  if(generating)return;setGenerating(true);
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   if(!row)throw new Error("The book brief is missing.");
   const prior=await db.getFirstAsync<{body:string}>("SELECT body FROM chapter_drafts WHERE book_id=? AND chapter_number<? ORDER BY chapter_number DESC,version DESC LIMIT 1",active.id,chapterNumber);
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const result=await generateChapterDraft(localModel,JSON.parse(row.brief_json),blueprint,chapterNumber,prior?.body??"");
   const version=await db.getFirstAsync<{v:number}>("SELECT COALESCE(MAX(version),0)+1 AS v FROM chapter_drafts WHERE book_id=? AND chapter_number=?",active.id,chapterNumber);
   await db.runAsync("INSERT INTO chapter_drafts(book_id,chapter_number,title,body,status,version,word_count) VALUES(?,?,?,?,?,?,?)",active.id,chapterNumber,result.title,result.body,"draft",version?.v??1,result.wordCount);
   setChapterDrafts(await db.getAllAsync<{chapter_number:number;title:string;body:string;word_count:number;status:string;version:number}>("SELECT d.chapter_number,d.title,d.body,d.word_count,d.status,d.version FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id));
   Alert.alert("New chapter version saved", "Chapter "+chapterNumber+": "+result.wordCount.toLocaleString()+" words. Review and approve it to replace the current manuscript chapter.");
  }catch(error){Alert.alert("Regeneration failed",error instanceof Error?error.message:"The local model could not regenerate this chapter.");}
  finally{setGenerating(false);}
 }
 async function approveChapterDrafts(){
  if(!active||!chapterDrafts.length)return Alert.alert("No chapter drafts","Generate at least one chapter before approving drafts.");
  const current=draft.trim();
  const chunks=current.split(/(?=^Chapter\s+\d+\b)/gim).filter(part=>part.trim());
  const chapterMap=new Map<number,string>();let preface="";
  for(const chunk of chunks){const match=chunk.match(/^Chapter\s+(\d+)(?:\s*[:—-]\s*[^\n]*)?/i);if(match)chapterMap.set(Number(match[1]),chunk.trim());else preface=(preface+"\n\n"+chunk.trim()).trim();}
  for(const ch of [...chapterDrafts].sort((a,b)=>a.chapter_number-b.chapter_number))chapterMap.set(ch.chapter_number,"Chapter "+ch.chapter_number+": "+ch.title+"\n\n"+ch.body);
  if(!chapterMap.size)return Alert.alert("No chapter drafts","Generate at least one chapter before approving drafts.");
  const next=[preface,...[...chapterMap.entries()].sort((a,b)=>a[0]-b[0]).map(([,body])=>body)].filter(Boolean).join("\n\n");
  if(next===current)return Alert.alert("Already up to date","The latest chapter drafts already match the manuscript.");
  if(current)await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Before approving chapter updates",current);
  await db.runAsync("UPDATE books SET manuscript=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",next,active.id);
  await db.runAsync("UPDATE chapter_drafts SET status='approved' WHERE book_id=?",active.id);
  setDraft(next);setActive({...active,manuscript:next});setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));await refresh();
  Alert.alert("Chapter drafts approved","The latest version of each drafted chapter has replaced its matching manuscript chapter. Existing manual content and earlier versions were preserved.");
 }
 async function proposeWholeBookRevision(){
  if(!active)return Alert.alert("Choose a book","Open a book before requesting a revision.");
  if(!model)return Alert.alert("Local model required","Import a GGUF model in Settings first.");
  if(!revisionRequest.trim())return Alert.alert("Revision direction required","Describe what you want changed across the book.");
  if(generating)return;setGenerating(true);
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   const manuscriptText=draft.trim();
   const brief=row?JSON.parse(row.brief_json):{title:active.title,genre:active.genre,premise:manuscriptText.slice(0,3000)};
   const saved=await db.getAllAsync<{chapter_number:number;title:string;body:string}>("SELECT d.chapter_number,d.title,d.body FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id);
   let sections:{chapter_number:number;title:string;body:string}[];
   if(manuscriptText){
    const chunks=manuscriptText.split(/(?=^Chapter\s+\d+\b)/gim).filter(part=>part.trim());
    sections=chunks.map((body,index)=>{const match=body.match(/^Chapter\s+(\d+)(?:\s*[:—-]\s*(.*))?/i);const number=Number(match?.[1]??index+1);return {chapter_number:number,title:match?.[2]?.trim()||("Chapter "+number),body:match?body.slice(match[0].length).trim():body.trim()};});
   }else sections=saved;
   const baseContent=manuscriptText||sections.map(section=>"Chapter "+section.chapter_number+": "+section.title+"\n\n"+section.body).join("\n\n");
   if(!baseContent.trim())throw new Error("Draft at least one chapter or add manuscript text before requesting a whole-book revision.");
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const revised=await reviseBookSections(localModel,brief,blueprint,sections.map(section=>({number:section.chapter_number,title:section.title,body:section.body})),revisionRequest.trim());
   const comparison=compareText(baseContent,revised);
   const snapshot=await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Before proposed revision",baseContent);
   await db.runAsync("UPDATE revision_candidates SET status='superseded',reviewed_at=CURRENT_TIMESTAMP WHERE book_id=? AND status='pending'",active.id);
   const delta=comparison.wordDelta>0?"+"+comparison.wordDelta.toLocaleString():comparison.wordDelta.toLocaleString();
   const summary="Proposed revision · "+sections.length+" section(s) · "+comparison.beforeWords.toLocaleString()+" → "+comparison.afterWords.toLocaleString()+" words ("+delta+"). Direction: "+revisionRequest.trim();
   const inserted=await db.runAsync("INSERT INTO revision_candidates(book_id,label,scope,request,base_version_id,candidate_content,change_summary,status) VALUES(?,?,?,?,?,?,?,?)",active.id,"Whole-book revision","whole_book",revisionRequest.trim(),Number(snapshot.lastInsertRowId),revised,summary,"pending");
   setCandidate({id:Number(inserted.lastInsertRowId),content:revised,summary,baseContent});setCandidateExpanded(false);setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));
   Alert.alert("Revision candidate ready","A separate candidate has been saved. Your current manuscript and chapter drafts are unchanged until you explicitly approve it.");
  }catch(error){Alert.alert("Revision could not be prepared",error instanceof Error?error.message:"The local model could not complete the requested revision.");}
  finally{setGenerating(false);}
 }

 async function runContinuityReview(){
  if(!active)return Alert.alert("Choose a book","Open a book before reviewing continuity.");
  if(!model)return Alert.alert("Local model required","Import a GGUF model in Settings first.");
  if(generating)return;
  setGenerating(true);setContinuityReview(null);
  try{
   const row=await db.getFirstAsync<{brief_json:string}>("SELECT brief_json FROM book_briefs WHERE book_id=?",active.id);
   const manuscriptText=draft.trim();
   const brief=row?JSON.parse(row.brief_json):{title:active.title,genre:active.genre,premise:manuscriptText.slice(0,3000)};
   const saved=await db.getAllAsync<{chapter_number:number;title:string;body:string}>("SELECT d.chapter_number,d.title,d.body FROM chapter_drafts d WHERE d.book_id=? AND d.version=(SELECT MAX(v.version) FROM chapter_drafts v WHERE v.book_id=d.book_id AND v.chapter_number=d.chapter_number) ORDER BY d.chapter_number",active.id);
   let sections:{number:number;title:string;body:string}[];
   if(saved.length)sections=saved.map(section=>({number:section.chapter_number,title:section.title,body:section.body}));
   else if(manuscriptText){
    const chunks=manuscriptText.split(/(?=^Chapter\\s+\\d+\\b)/gim).filter(part=>part.trim());
    sections=chunks.map((body,index)=>{const match=body.match(/^Chapter\\s+(\\d+)(?:\\s*[:—-]\\s*(.*))?/i);const number=Number(match?.[1]??index+1);return {number,title:match?.[2]?.trim()||("Chapter "+number),body:match?body.slice(match[0].length).trim():body.trim()};});
   }else sections=[];
   if(sections.length<2)throw new Error("Add at least two chapter drafts or manuscript chapters before running a continuity review.");
   await localModel.load({modelUri:model.uri,contextSize:4096,gpuLayers});
   const review=await reviewManuscriptContinuity(localModel,brief,blueprint,sections);
   setContinuityReview(review);
   Alert.alert("Continuity review complete",review.findings.length+" potential issue(s) found. Review each finding before changing the manuscript or Story Bible.");
  }catch(error){Alert.alert("Continuity review could not finish",error instanceof Error?error.message:"The local model could not complete the review.");}
  finally{setGenerating(false);}
 }
 async function approveRevision(){
  if(!active||!candidate)return;
  const currentContent=draft.trim()||chapterDrafts.map(ch=>"Chapter "+ch.chapter_number+": "+ch.title+"\n\n"+ch.body).join("\n\n");
  if(currentContent.trim()!==candidate.baseContent.trim())return Alert.alert("Manuscript changed","This revision was created from an earlier manuscript state. Your current manuscript or chapter drafts have changed. Create a fresh revision candidate before promoting it so newer work is not overwritten.");
  await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Approved whole-book revision",candidate.content);
  await db.runAsync("UPDATE books SET manuscript=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",candidate.content,active.id);
  await db.runAsync("UPDATE revision_candidates SET status='approved',reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",candidate.id);
  setDraft(candidate.content);setActive({...active,manuscript:candidate.content});setCandidate(null);setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));await refresh();
  Alert.alert("Revision approved","The new version is now the book's manuscript. The previous version remains in version history.");
 }
 async function rejectRevision(){if(!candidate)return;await db.runAsync("UPDATE revision_candidates SET status='rejected',reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",candidate.id);setCandidate(null);Alert.alert("Candidate rejected","Your original manuscript and chapter drafts remain unchanged.");}
 async function restoreVersion(version:{id:number;label:string;content:string}){
  if(!active)return;
  Alert.alert("Restore this version?",`Restore “${version.label}”? Your current manuscript will first be saved as a new version.`,[{text:"Cancel",style:"cancel"},{text:"Restore",onPress:()=>{void (async()=>{await db.runAsync("INSERT INTO manuscript_versions(book_id,label,content) VALUES(?,?,?)",active.id,"Before restore",draft);await db.runAsync("UPDATE books SET manuscript=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",version.content,active.id);setDraft(version.content);setActive({...active,manuscript:version.content});setVersions(await db.getAllAsync<{id:number;label:string;created_at:string;content:string}>("SELECT id,label,created_at,content FROM manuscript_versions WHERE book_id=? ORDER BY id DESC LIMIT 20",active.id));await refresh();Alert.alert("Version restored","The selected version is now the current manuscript. Your previous content remains in history.");})().catch(error=>Alert.alert("Restore failed",error instanceof Error?error.message:"Could not restore this version."));}}]);
 }
 async function toggleGpuAcceleration(){if(generating||modelBusy)return;await localModel.unload();setGpuLayers(current=>current>0?0:99);Alert.alert("Acceleration preference changed",gpuLayers>0?"CPU-only mode will be used on the next model load.":"GPU offload will be requested on the next model load. If the device cannot initialize GPU inference, AI Core will fall back to CPU.");}
 async function importLocalModel(){
  if(modelBusy)return;setModelBusy(true);
  let temporary:File|null=null,destination:File|null=null,committed=false;
  try{
   const picked=await DocumentPicker.getDocumentAsync({type:"*/*",copyToCacheDirectory:false});
   if(picked.canceled)return;
   const asset=picked.assets[0];
   if(!asset.name.toLowerCase().endsWith(".gguf"))return Alert.alert("Choose a GGUF model","Select a local .gguf model file.");
   if(!asset.size||asset.size<1024*1024)return Alert.alert("Model file looks invalid","The selected file is missing a valid size.");
   const requiredSpace=asset.size+128*1024*1024;
   if(Paths.availableDiskSpace>0&&Paths.availableDiskSpace<requiredSpace)throw new Error("Not enough free internal storage. This import needs about "+(requiredSpace/1024/1024).toFixed(0)+" MB including safety headroom. Free space and try again; your current model has not been changed.");
   const folder=new Directory(Paths.document,"models");folder.create({idempotent:true,intermediates:true});
   const safeName=asset.name.replace(/[^a-zA-Z0-9._-]/g,"_");
   const uniqueName=Date.now()+"-"+safeName;
   destination=new File(folder,uniqueName);
   temporary=new File(folder,uniqueName+".importing");
   await new File(asset.uri).copy(temporary);
   const header=temporary.open(FileMode.ReadOnly);const magic=header.readBytesSync(4);header.close();
   if(String.fromCharCode(...magic)!=="GGUF")throw new Error("The selected file does not have a valid GGUF header.");
   await temporary.move(destination);
   const previousUri=model?.uri;
   await localModel.unload();
   await db.runAsync("INSERT OR REPLACE INTO local_models(id,name,uri,size_bytes) VALUES(1,?,?,?)",asset.name,destination.uri,asset.size);
   committed=true;
   setModel({name:asset.name,uri:destination.uri,size_bytes:asset.size});
   if(previousUri&&previousUri!==destination.uri){try{new File(previousUri).delete();}catch{}}
   Alert.alert("Model added","The GGUF model is stored inside Twizted Studio on this device. Load it when you start an AI Core conversation.");
  }catch(error){
   if(temporary?.exists)try{temporary.delete();}catch{}
   if(!committed&&destination?.exists)try{destination.delete();}catch{}
   Alert.alert("Model import failed",error instanceof Error?error.message:"Could not copy the selected model into app storage.");
  }finally{setModelBusy(false);}
 }
 const Action=({children,onPress,disabled=false}:{children:string;onPress:()=>void;disabled?:boolean})=><Pressable disabled={disabled} onPress={onPress} style={[s.action,disabled&&{opacity:.4}]}><Text style={s.actionText}>{children}</Text></Pressable>;
 const Nav=({name,glyph}:{name:string;glyph:string})=><Pressable onPress={()=>setTab(name)} style={s.navItem}><Text style={[s.navGlyph,tab===name&&{color:C.purple}]}>{glyph}</Text><Text style={[s.navLabel,tab===name&&{color:C.purple}]}>{name}</Text></Pressable>;
 if(busy)return <View style={s.center}><ActivityIndicator color={C.purple}/><Text style={s.muted}>Opening your studio…</Text></View>;
 return <SafeAreaView style={s.safe}><StatusBar barStyle="light-content"/>
 <View style={s.header}><View><Text style={s.brand}>TWIZTED <Text style={{color:C.purple}}>STUDIO</Text></Text><Text style={s.eyebrow}>YOUR STORIES. YOUR SPACE.</Text></View><Text style={s.online}>● ON DEVICE</Text></View>
 {tab==="Home"&&<ScrollView contentContainerStyle={s.content}><Text style={s.kicker}>WRITER'S DESK</Text><Text style={s.hero}>Make room for{"\n"}the next great story.</Text><Text style={s.sub}>Your writing stays on this device. Pick up where you left off.</Text><View style={s.stats}><Stat v={String(books.length)} l="BOOKS"/><Stat v={books.reduce((n,b)=>n+wc(b.manuscript),0).toLocaleString()} l="WORDS"/><Stat v={String(people.length)} l="CHARACTERS"/></View><Text style={s.section}>RECENT PROJECTS</Text>{books.slice(0,3).map(b=><BookCard key={b.id} book={b} open={()=>openBook(b)}/>)}{!books.length&&<Empty title="Your library starts here" body="Create your first book and give your story a home."/>}<Action onPress={()=>setModal(true)}>＋  CREATE A NEW BOOK</Action><View style={s.tip}><Text style={s.tipTitle}>✦ BUILT FOR DEEP WORK</Text><Text style={s.muted}>No account. No connection. Just you and the story.</Text></View></ScrollView>}
 {tab==="AI Core"&&<ScrollView contentContainerStyle={s.content}><Text style={s.kicker}>YOUR CREATIVE PARTNER</Text><Text style={s.hero}>AI Core</Text><Text style={s.sub}>Shape a book from a simple idea, then keep discussing its direction as the story develops.</Text><View style={s.tip}><Text style={s.tipTitle}>AI ENGINE STATUS</Text><Text style={s.muted}>{model?"Local model ready: "+model.name:"Select a local GGUF model in Settings to enable genuine offline AI generation."} Nothing is sent online.</Text></View><Text style={s.section}>BOOK CREATION BRIEF</Text><Field label="WORKING TITLE" value={briefTitle} change={setBriefTitle} placeholder="What is your book called?"/><Field label="GENRE" value={briefGenre} change={setBriefGenre} placeholder="Fantasy, thriller, romance…"/><Field label="TOTAL CHAPTERS" value={briefChapters} change={setBriefChapters} placeholder="30"/><Field label="TARGET WORDS PER CHAPTER" value={briefWords} change={setBriefWords} placeholder="2300"/><Field label="TONE / STYLE" value={briefTone} change={setBriefTone} placeholder="Cinematic, dark, humorous…"/><Field label="POINT OF VIEW" value={briefPOV} change={setBriefPOV} placeholder="First person / Third person"/><Field label="TARGET AUDIENCE" value={briefAudience} change={setBriefAudience} placeholder="Adult, YA, middle grade…"/><Field label="THEMES (COMMA SEPARATED)" value={briefThemes} change={setBriefThemes} placeholder="Found family, sacrifice, identity…"/><Field label="SETTING" value={briefSetting} change={setBriefSetting} placeholder="World, era, locations, rules…"/><Field label="ENDING PREFERENCE" value={briefEnding} change={setBriefEnding} placeholder="Hopeful, tragic, open-ended…"/><Text style={s.label}>MAIN CAST (ONE PER LINE: NAME — ROLE — DESCRIPTION)</Text><TextInput value={briefCast} onChangeText={setBriefCast} multiline placeholder="Ari — protagonist — reluctant heir to a hidden kingdom" placeholderTextColor="#71667F" style={s.chatInput}/><Text style={s.label}>CONTENT BOUNDARIES (ONE PER LINE)</Text><TextInput value={briefBoundaries} onChangeText={setBriefBoundaries} multiline placeholder="Themes or material to avoid, rating limits, sensitive plot boundaries…" placeholderTextColor="#71667F" style={s.chatInput}/><Text style={s.label}>PREMISE & STORY DETAILS</Text><TextInput value={briefPremise} onChangeText={setBriefPremise} multiline textAlignVertical="top" placeholder="Describe the story, characters, setting, conflicts, and anything the AI should preserve." placeholderTextColor="#71667F" style={[s.chatInput,{minHeight:150}]}/><Action onPress={saveBookBrief}>SAVE BOOK BRIEF & CREATE PROJECT</Action>{active&&<><Text style={s.section}>STORY BLUEPRINT</Text><Text style={s.muted}>{blueprint?blueprint.chapters.length+" chapter outlines saved · review the plan below.":"Generate a structured story plan from this book brief using your selected local model."}</Text><Action disabled={generating} onPress={generateBlueprint}>{generating?"BUILDING STORY BLUEPRINT…":"✦ GENERATE STORY BLUEPRINT"}</Action>{blueprint&&<><View style={s.tip}><Text style={s.tipTitle}>{blueprint.logline||blueprint.bookTitle}</Text><Text style={s.muted}>{blueprint.readerPromise}</Text>{blueprint.chapters.map(ch=><View key={ch.number} style={{marginTop:10}}><Text style={s.title}>Chapter {ch.number}: {ch.workingTitle}</Text><Text style={s.muted}>{ch.purpose}</Text></View>)}</View><Text style={s.section}>CHAPTER DRAFTS · {chapterDrafts.length}/{blueprint.chapters.length}</Text><Action disabled={generating||chapterDrafts.length>=blueprint.chapters.length} onPress={draftNextChapter}>{generating?"DRAFTING CHAPTER…":"✦ DRAFT NEXT CHAPTER"}</Action><Action disabled={generating||chapterDrafts.length>=blueprint.chapters.length} onPress={draftRemainingChapters}>{generating?"GENERATING BOOK…":"✦ GENERATE ALL REMAINING CHAPTERS"}</Action>{generationProgress?<Text style={s.muted}>{generationProgress}</Text>:null}{chapterDrafts.map(ch=><View key={ch.chapter_number+"-"+ch.version} style={s.setting}><Text style={s.title}>Chapter {ch.chapter_number}: {ch.title}</Text><Text style={s.muted}>{ch.word_count.toLocaleString()} words · version {ch.version} · {ch.status.toUpperCase()}</Text>{editingChapter===ch.chapter_number?<><TextInput value={editingTitle} onChangeText={setEditingTitle} placeholder="Chapter title" placeholderTextColor="#71667F" style={s.input}/><TextInput value={editingBody} onChangeText={setEditingBody} multiline textAlignVertical="top" placeholder="Chapter text" placeholderTextColor="#71667F" style={[s.chatInput,{minHeight:220}]}/><Action onPress={saveChapterEdit}>SAVE NEW CHAPTER VERSION</Action><Action onPress={()=>setEditingChapter(null)}>CANCEL EDIT</Action></>:<><Text style={s.muted}>{ch.body.slice(0,360)}{ch.body.length>360?"…":""}</Text><Action onPress={()=>beginChapterEdit(ch)}>EDIT CHAPTER</Action><Action disabled={generating} onPress={()=>regenerateChapter(ch.chapter_number)}>REGENERATE CHAPTER</Action></>}</View>)}</>}<Action onPress={approveChapterDrafts}>APPROVE DRAFTS & ADD TO MANUSCRIPT</Action><Text style={s.section}>WHOLE-BOOK REVISION</Text><Text style={s.muted}>Create a separate candidate by revising the drafted chapters. Your current manuscript stays untouched until you approve it.</Text><TextInput value={revisionRequest} onChangeText={setRevisionRequest} multiline placeholder="Describe the changes you want across the book…" placeholderTextColor="#71667F" style={s.chatInput}/><Action disabled={generating} onPress={proposeWholeBookRevision}>{generating?"PREPARING REVISION…":"PROPOSE WHOLE-BOOK REVISION"}</Action>{candidate&&<View style={s.tip}><Text style={s.tipTitle}>PENDING REVISION CANDIDATE</Text><Text style={s.muted}>{candidate.summary}</Text><Text style={s.muted}>{candidateExpanded?candidate.content:candidate.content.slice(0,900)+"…"}</Text><Action onPress={()=>setCandidateExpanded(value=>!value)}>{candidateExpanded?"COLLAPSE CANDIDATE":"VIEW FULL CANDIDATE"}</Action><Action onPress={approveRevision}>APPROVE & PROMOTE THIS VERSION</Action><Action onPress={rejectRevision}>REJECT CANDIDATE</Action></View>}<Text style={s.section}>MANUSCRIPT VERSION HISTORY</Text>{versions.map(version=><View key={version.id} style={s.setting}><Text style={s.title}>{version.label}</Text><Text style={s.muted}>{version.created_at} · {version.content.trim()?version.content.trim().split(/\s+/).length:0} words</Text><Action onPress={()=>restoreVersion(version)}>RESTORE THIS VERSION</Action></View>)}
<Text style={s.section}>CONTINUITY REVIEW</Text>
<Text style={s.muted}>Compare chapter drafts for contradictions, timeline drift, character details, world rules, and unresolved threads. Findings are suggestions only; nothing is changed automatically.</Text>
<Action disabled={generating} onPress={runContinuityReview}>{generating?"REVIEWING CHAPTERS…":"✦ RUN CONTINUITY REVIEW"}</Action>
{continuityReview&&<View style={s.tip}>
 <Text style={s.tipTitle}>{continuityReview.findings.length} FINDING(S) · AUTHOR REVIEW REQUIRED</Text>
 {continuityReview.findings.map((finding,index)=><View key={index} style={s.setting}>
  <Text style={s.title}>{finding.severity.toUpperCase()} · {finding.category}</Text>
  <Text style={s.muted}>Chapter(s): {finding.chapters.join(", ")||"Not specified"}</Text>
  {finding.evidence?<Text style={s.muted}>Evidence: {finding.evidence}</Text>:null}
  <Text style={s.muted}>{finding.explanation}</Text>
  {finding.suggestedCheck?<Text style={s.muted}>Check: {finding.suggestedCheck}</Text>:null}
 </View>)}
 {continuityReview.consistentDetails.length? <><Text style={s.title}>DETAILS THAT APPEAR CONSISTENT</Text>{continuityReview.consistentDetails.map((item,index)=><Text key={index} style={s.muted}>• {item}</Text>)}</>:null}
 {continuityReview.reviewLimitations.map((item,index)=><Text key={"lim"+index} style={s.muted}>Review limitation: {item}</Text>)}
</View>}
</>}<Text style={s.section}>BOOK DEVELOPMENT CHAT</Text><Text style={s.muted}>Discuss plot direction, character arcs, pacing, themes, or changes. Conversation entries are stored on this device.</Text><View style={s.chatBox}>{chatMessages.map((m,i)=><View key={i} style={[s.chatBubble,m.speaker==="user"?s.userBubble:s.assistantBubble]}><Text style={s.chatSpeaker}>{m.speaker==="user"?"YOU":"AI CORE"}</Text><Text style={s.chatContent}>{m.content}</Text></View>)}{!chatMessages.length&&<Text style={s.muted}>Your planning conversation will appear here.</Text>}</View><TextInput value={chatText} onChangeText={setChatText} multiline placeholder="Tell the assistant what you want to explore or change…" placeholderTextColor="#71667F" style={s.chatInput}/><Action disabled={generating} onPress={sendAiMessage}>{generating?"AI CORE IS WRITING…":"SEND TO AI CORE"}</Action><Text style={s.muted}>Full-book rewrites will use a protected revision workflow: create a proposed version, compare it with the current manuscript, and let the writer approve or restore versions. Existing text will never be silently overwritten.</Text></ScrollView>}
 {tab==="Library"&&<ScrollView contentContainerStyle={s.content}><Text style={s.kicker}>YOUR WORKS</Text><Text style={s.hero}>The Library</Text><Text style={s.sub}>Every book is its own project space.</Text><Action onPress={()=>setModal(true)}>＋ NEW BOOK</Action>{books.map(b=><BookCard key={b.id} book={b} open={()=>openBook(b)}/>)}{!books.length&&<Empty title="Nothing on the shelf yet" body="Start a new project."/>}</ScrollView>}
 {tab==="Editor"&&<View style={{flex:1}}><View style={s.editorHead}><Pressable onPress={()=>setTab("Library")}><Text style={s.link}>← LIBRARY</Text></Pressable><Text style={s.title}>{active?.title}</Text><Text style={s.muted}>{wc(draft)} words · LOCAL DRAFT</Text><View style={{flexDirection:"row",gap:8,marginTop:8}}><Action onPress={importManuscript}>IMPORT .TXT / .MD</Action><Action onPress={exportManuscript}>EXPORT .MD</Action></View></View><TextInput value={draft} onChangeText={setDraft} multiline textAlignVertical="top" placeholder="The first line is waiting…" placeholderTextColor="#71667F" style={s.editor}/><Action onPress={save}>SAVE DRAFT</Action></View>}
 {tab==="Story Bible"&&<ScrollView contentContainerStyle={s.content}><Text style={s.kicker}>WORLD & CAST</Text><Text style={s.hero}>Story Bible</Text><Text style={s.sub}>{active?"Current book: "+active.title:"Open a book from Library to add characters."}</Text><Action disabled={!active} onPress={beginAddPerson}>＋ ADD CHARACTER</Action>{people.filter(p=>active&&p.book_id===active.id).map(p=><View key={p.id} style={s.person}><Text style={s.title}>{p.name}</Text><Text style={s.muted}>{p.role||"Character"}</Text>{p.goal?<Text style={s.muted}>Goal: {p.goal}</Text>:null}{p.conflict?<Text style={s.muted}>Conflict: {p.conflict}</Text>:null}{p.arc?<Text style={s.muted}>Arc: {p.arc}</Text>:null}<Action onPress={()=>beginPersonEdit(p)}>EDIT CHARACTER</Action></View>)}{(!active||!people.some(p=>p.book_id===active.id))&&<Empty title="Build your story world" body="Characters are the first Story Bible tool. Locations, lore, relationships, and timelines follow."/>}</ScrollView>}
 {tab==="Notes"&&<View style={s.content}><Text style={s.kicker}>IDEAS & FRAGMENTS</Text><Text style={s.hero}>Notes</Text><Text style={s.sub}>Book-linked notes, research clippings, scene ideas, and searchable tags are in the next milestone.</Text></View>}
 {tab==="Settings"&&<ScrollView contentContainerStyle={s.content}><Text style={s.kicker}>CONTROL ROOM</Text><Text style={s.hero}>Settings</Text><Setting title="Privacy first" body="Projects are stored in the app's local SQLite database on this device."/><Setting title="Network access" body="Online research is not connected yet. Future research tools will be user-initiated."/><Setting title="Backups & restore" body="Manuscript text import and Markdown export are available. Full-project backup and restore are still planned."/><View style={s.setting}><Text style={s.title}>Inference acceleration</Text><Text style={s.muted}>{gpuLayers>0?"GPU offload is requested. Unsupported GPU initialization automatically falls back to CPU.":"CPU-only inference is selected. Enable GPU offload to request supported device acceleration."}</Text><Action disabled={generating||modelBusy} onPress={toggleGpuAcceleration}>{gpuLayers>0?"USE CPU MODE":"ENABLE GPU OFFLOAD"}</Action></View><View style={s.setting}><Text style={s.title}>Local AI model</Text><Text style={s.muted}>{model?model.name+" · "+(model.size_bytes/1024/1024).toFixed(0)+" MB":"No GGUF model selected. Import a model stored on your device."}</Text><Action disabled={modelBusy} onPress={importLocalModel}>{modelBusy?"IMPORTING MODEL…":"＋ IMPORT GGUF MODEL"}</Action><Text style={s.muted}>Models stay in app-private storage. Choose a model that fits your device memory; a 4K context is the current default.</Text><Text style={s.muted}>Available internal storage: {(Paths.availableDiskSpace/1024/1024/1024).toFixed(1)} GB</Text></View><Text style={s.muted}>TWIZTED STUDIO · DEVELOPMENT BUILD 0.1.0</Text></ScrollView>}
 <View style={s.nav}><Nav name="Home" glyph="⌂"/><Nav name="Library" glyph="▤"/><Nav name="AI Core" glyph="✦"/><Nav name="Story Bible" glyph="✧"/><Nav name="Notes" glyph="☷"/><Nav name="Settings" glyph="⚙"/></View>
 <Modal visible={modal} transparent animationType="fade" onRequestClose={()=>setModal(false)}><View style={s.shade}><View style={s.modal}><Text style={s.title}>Create a book</Text><Field label="BOOK TITLE" value={title} change={setTitle} placeholder="The name of your story"/><Field label="GENRE (OPTIONAL)" value={genre} change={setGenre} placeholder="Fantasy, thriller, romance…"/><View style={s.row}><Pressable onPress={()=>setModal(false)}><Text style={s.muted}>CANCEL</Text></Pressable><Action onPress={createBook}>CREATE BOOK</Action></View></View></View></Modal>
 <Modal visible={personModal} transparent animationType="fade" onRequestClose={closePersonModal}><View style={s.shade}><View style={s.modal}><Text style={s.title}>{editingPersonId!==null?"Edit character":"Add a character"}</Text><Field label="NAME" value={person} change={setPerson} placeholder="Character name"/><Field label="ROLE" value={role} change={setRole} placeholder="Protagonist, mentor…"/><Field label="GOAL" value={personGoal} change={setPersonGoal} placeholder="What does this character want?"/><Field label="CONFLICT / BACKSTORY" value={personConflict} change={setPersonConflict} placeholder="What stands in their way?"/><Field label="CHARACTER ARC" value={personArc} change={setPersonArc} placeholder="How will they change?"/><View style={s.row}><Pressable onPress={closePersonModal}><Text style={s.muted}>CANCEL</Text></Pressable><Action onPress={addPerson}>{editingPersonId!==null?"SAVE CHARACTER":"ADD CHARACTER"}</Action></View></View></View></Modal>
 </SafeAreaView>;
}
function Stat({v,l}:{v:string;l:string}){return <View style={s.stat}><Text style={s.statValue}>{v}</Text><Text style={s.muted}>{l}</Text></View>;}
function BookCard({book,open}:{book:Book;open:()=>void}){return <Pressable onPress={open} style={s.book}><View style={s.spine}/><View style={{flex:1}}><Text style={s.title}>{book.title}</Text><Text style={s.muted}>{book.genre||"Uncategorized"} · {wc(book.manuscript)} words</Text></View><Text style={s.link}>›</Text></Pressable>;}
function Empty({title,body}:{title:string;body:string}){return <View style={s.empty}><Text style={s.link}>✧</Text><Text style={s.title}>{title}</Text><Text style={s.muted}>{body}</Text></View>;}
function Setting({title,body}:{title:string;body:string}){return <View style={s.setting}><Text style={s.title}>{title}</Text><Text style={s.muted}>{body}</Text></View>;}
function Field({label,value,change,placeholder}:{label:string;value:string;change:(v:string)=>void;placeholder:string}){return <><Text style={s.label}>{label}</Text><TextInput value={value} onChangeText={change} placeholder={placeholder} placeholderTextColor="#756B80" style={s.input}/></>;}
const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:C.bg},center:{flex:1,backgroundColor:C.bg,alignItems:"center",justifyContent:"center",gap:12},muted:{color:C.muted,fontSize:12,lineHeight:19},header:{padding:18,borderBottomWidth:1,borderBottomColor:C.line,flexDirection:"row",justifyContent:"space-between",alignItems:"center"},brand:{color:C.text,fontSize:17,fontWeight:"900",letterSpacing:2},eyebrow:{color:C.muted,fontSize:9,letterSpacing:2,marginTop:3},online:{color:C.green,fontSize:9,fontWeight:"800"},
 content:{padding:22,paddingBottom:35},kicker:{color:C.purple,fontSize:10,fontWeight:"900",letterSpacing:2.5,marginTop:8},hero:{color:C.text,fontSize:34,fontWeight:"900",lineHeight:40,marginTop:12},sub:{color:C.muted,fontSize:14,lineHeight:21,marginTop:10,marginBottom:22},stats:{flexDirection:"row",backgroundColor:C.panel,borderColor:C.line,borderWidth:1,borderRadius:15,padding:17,marginBottom:26},stat:{flex:1,alignItems:"center"},statValue:{color:C.text,fontSize:22,fontWeight:"900"},section:{color:C.muted,fontSize:10,fontWeight:"900",letterSpacing:1.8,marginBottom:12},
 book:{backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:14,padding:15,marginBottom:10,flexDirection:"row",alignItems:"center",gap:12},spine:{width:4,height:44,borderRadius:4,backgroundColor:C.purple},title:{color:C.text,fontSize:15,fontWeight:"800"},link:{color:C.purple,fontSize:17,fontWeight:"900"},action:{backgroundColor:C.button,borderRadius:11,padding:14,alignItems:"center",justifyContent:"center",marginVertical:10,minHeight:48},actionText:{color:"white",fontSize:11,fontWeight:"900",letterSpacing:1},tip:{marginTop:18,padding:16,backgroundColor:"#191427",borderWidth:1,borderColor:"#45315E",borderRadius:13},tipTitle:{color:C.purple,fontSize:10,fontWeight:"900",marginBottom:7},
 nav:{flexDirection:"row",borderTopWidth:1,borderTopColor:C.line,backgroundColor:"#100D18",paddingTop:9,paddingBottom:Platform.OS==="android"?12:5},navItem:{flex:1,minHeight:48,alignItems:"center",justifyContent:"center",gap:2},navGlyph:{color:C.muted,fontSize:20},navLabel:{color:C.muted,fontSize:8,fontWeight:"700"},
 chatBox:{backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:13,padding:12,minHeight:100,marginTop:10,gap:9},chatBubble:{padding:12,borderRadius:11,maxWidth:"92%"},userBubble:{alignSelf:"flex-end",backgroundColor:"#35264C"},assistantBubble:{alignSelf:"flex-start",backgroundColor:"#211A30"},chatSpeaker:{color:C.purple,fontSize:9,fontWeight:"900",letterSpacing:1,marginBottom:5},chatContent:{color:C.text,fontSize:13,lineHeight:19},chatInput:{minHeight:80,color:C.text,backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:11,padding:13,textAlignVertical:"top",marginTop:10},editorHead:{padding:17,borderBottomWidth:1,borderBottomColor:C.line,gap:7},editor:{flex:1,color:C.text,fontSize:17,lineHeight:28,padding:22,textAlignVertical:"top"},person:{padding:15,backgroundColor:C.panel,borderColor:C.line,borderWidth:1,borderRadius:12,marginBottom:9},empty:{padding:25,alignItems:"center",gap:10,borderWidth:1,borderStyle:"dashed",borderColor:C.line,borderRadius:14,marginTop:14},setting:{padding:16,backgroundColor:C.panel,borderColor:C.line,borderWidth:1,borderRadius:13,marginBottom:10},
 shade:{flex:1,backgroundColor:"rgba(0,0,0,.8)",justifyContent:"center",padding:20},modal:{backgroundColor:C.panel,borderWidth:1,borderColor:C.line,borderRadius:18,padding:20},label:{color:C.purple,fontSize:9,fontWeight:"900",letterSpacing:1.4,marginTop:15,marginBottom:7},input:{backgroundColor:C.bg,borderWidth:1,borderColor:C.line,borderRadius:10,padding:13,color:C.text,minHeight:48},row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",marginTop:16}
});
