"""TreeViewer - map a folder as a tree, search it, and export it to JSON, CSV or text."""

import os
import sys
import json
import csv
import stat
from datetime import datetime
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, scrolledtext
import threading


class ScanStopped(Exception):
    """Raised inside a scan when the user presses Stop."""


class DirectoryMapper:
    def __init__(self):
        self.root = tk.Tk()
        self.root.title("TreeViewer - Directory Structure Analyzer")
        self.root.geometry("1200x900")
        
        # Modern color scheme - Light mode (Dijon Mustard Theme)
        self.light_colors = {
            'bg': '#f5f5f5',           # Light gray background
            'card_bg': '#ffffff',       # White cards
            'primary': '#d4a017',       # Dijon mustard yellow
            'secondary': '#8b8b8b',     # Heather gray
            'success': '#d4a017',       # Dijon mustard for success
            'warning': '#d4a017',       # Dijon mustard for warning
            'text': '#1a1a1a',          # Near black text
            'border': '#cccccc',        # Light gray border
            'results_bg': '#ffffff',    # White results background
            'results_fg': '#1a1a1a'     # Near black results text
        }
        
        # Dark mode color scheme (Inverse with Dijon accent)
        self.dark_colors = {
            'bg': '#1a1a1a',            # Black background
            'card_bg': '#2a2a2a',       # Dark gray cards
            'primary': '#d4a017',       # Dijon mustard yellow
            'secondary': '#8b8b8b',     # Heather gray
            'success': '#d4a017',       # Dijon mustard for success
            'warning': '#d4a017',       # Dijon mustard for warning
            'text': '#f5f5f5',          # Light gray text
            'border': '#3a3a3a',        # Dark border
            'results_bg': '#1a1a1a',    # Black results background
            'results_fg': '#f5f5f5'     # Light gray results text
        }
        
        # Start with light mode
        self.is_dark_mode = False
        self.colors = self.light_colors.copy()
        
        self.root.configure(bg=self.colors['bg'])
        
        # Variables
        self.scan_data = {}
        self.is_scanning = False
        self.scan_thread = None
        self.scan_failure = None
        self.stop_requested = threading.Event()
        self.line_paths = {}            # results line number -> full path
        self.last_search = None         # (term, list of match positions, current match)
        self.popout_window = None
        self.is_popped_out = False
        
        self.setup_styles()
        self.setup_ui()
        
    def setup_styles(self):
        style = ttk.Style()
        style.theme_use('clam')
        self.configure_styles()
        
    def configure_styles(self):
        """Apply the current colors to every ttk style"""
        style = ttk.Style()
        card_bg = self.colors['card_bg']
        text = self.colors['text']
        
        style.configure('Title.TLabel', 
                       font=('Segoe UI', 18, 'bold'),
                       foreground=self.colors['primary'],
                       background=self.colors['bg'])
        
        # Headings, labels and checkboxes all sit on cards
        style.configure('Heading.TLabel',
                       font=('Segoe UI', 11, 'bold'),
                       foreground=text,
                       background=card_bg)
        style.configure('TLabel', foreground=text, background=card_bg)
        style.configure('TCheckbutton', foreground=text, background=card_bg)
        style.map('TCheckbutton', background=[('active', card_bg)])
        
        style.configure('Card.TFrame',
                       background=card_bg,
                       relief='solid',
                       borderwidth=1)
        
        style.configure('Primary.TButton',
                       font=('Segoe UI', 9, 'bold'),
                       background=self.colors['primary'],
                       foreground='#1a1a1a')
        
        style.map('Primary.TButton',
                 background=[('active', '#c49516'),    # Darker mustard on hover
                           ('!active', self.colors['primary'])],
                 foreground=[('active', '#1a1a1a'),
                           ('!active', '#1a1a1a')])
        
        for field in ('TEntry', 'TSpinbox'):
            style.configure(field,
                           fieldbackground=card_bg,
                           foreground=text,
                           insertcolor=text,
                           bordercolor=self.colors['border'])
        
    def setup_ui(self):
        # Main container with padding
        main_container = tk.Frame(self.root, bg=self.colors['bg'])
        main_container.pack(fill=tk.BOTH, expand=True, padx=20, pady=20)
        
        # Title
        title_frame = tk.Frame(main_container, bg=self.colors['bg'])
        title_frame.pack(fill=tk.X, pady=(0, 20))
        
        # Title and theme toggle container
        title_container = tk.Frame(title_frame, bg=self.colors['bg'])
        title_container.pack(fill=tk.X, padx=10)
        
        # Left side - Title
        title_left = tk.Frame(title_container, bg=self.colors['bg'])
        title_left.pack(side=tk.LEFT, expand=True, fill=tk.X)
        
        title_label = ttk.Label(title_left, text="🗂️ TreeViewer", 
                               style='Title.TLabel')
        title_label.pack(anchor=tk.W)
        
        # Right side - Theme toggle
        theme_frame = tk.Frame(title_container, bg=self.colors['bg'])
        theme_frame.pack(side=tk.RIGHT, padx=(20, 0))
        
        self.theme_toggle_btn = ttk.Button(theme_frame, text="Dark Mode", 
                                          command=self.toggle_theme,
                                          style='Primary.TButton',
                                          width=12)
        self.theme_toggle_btn.pack()
        
        subtitle_label = ttk.Label(title_frame, text="Map and analyze directory structures with advanced filtering options",
                                  font=('Segoe UI', 10),
                                  foreground=self.colors['secondary'],
                                  background=self.colors['bg'])
        subtitle_label.pack(pady=(5, 0), padx=10)
        
        # Configuration card
        config_card = ttk.Frame(main_container, style='Card.TFrame', padding=20)
        config_card.pack(fill=tk.X, pady=(0, 15))
        
        # Path selection section
        path_section = tk.Frame(config_card, bg=self.colors['card_bg'])
        path_section.pack(fill=tk.X, pady=(0, 15))
        
        ttk.Label(path_section, text="📁 Select Directory to Map", 
                 style='Heading.TLabel').pack(anchor=tk.W)
        
        path_frame = tk.Frame(path_section, bg=self.colors['card_bg'])
        path_frame.pack(fill=tk.X, pady=(5, 0))
        
        self.path_var = tk.StringVar()
        path_entry = ttk.Entry(path_frame, textvariable=self.path_var, 
                              font=('Segoe UI', 10), width=70)
        path_entry.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 10))
        
        browse_btn = ttk.Button(path_frame, text="Browse", 
                               command=self.browse_directory, style='Primary.TButton')
        browse_btn.pack(side=tk.RIGHT)
        
        # Exclusion section
        exclusion_section = tk.Frame(config_card, bg=self.colors['card_bg'])
        exclusion_section.pack(fill=tk.X, pady=(0, 15))
        
        exclusion_header = tk.Frame(exclusion_section, bg=self.colors['card_bg'])
        exclusion_header.pack(fill=tk.X)
        
        ttk.Label(exclusion_header, text="🚫 Exclude Subfolders", 
                 style='Heading.TLabel').pack(side=tk.LEFT)
        
        add_exclusion_btn = ttk.Button(exclusion_header, text="+ Add Exclusion", 
                                      command=self.add_exclusion_field,
                                      style='Primary.TButton')
        add_exclusion_btn.pack(side=tk.RIGHT)
        
        # Scrollable frame for exclusions
        self.exclusions_container = tk.Frame(exclusion_section, bg=self.colors['card_bg'])
        self.exclusions_container.pack(fill=tk.X, pady=(5, 0))
        
        # List to keep track of exclusion entries
        self.exclusion_entries = []
        
        # File extension filter section
        filter_section = tk.Frame(config_card, bg=self.colors['card_bg'])
        filter_section.pack(fill=tk.X, pady=(0, 15))
        
        ttk.Label(filter_section, text="🔍 File Extension Filter (optional)", 
                 style='Heading.TLabel').pack(anchor=tk.W)
        
        filter_frame = tk.Frame(filter_section, bg=self.colors['card_bg'])
        filter_frame.pack(fill=tk.X, pady=(5, 0))
        
        self.extension_var = tk.StringVar()
        extension_entry = ttk.Entry(filter_frame, textvariable=self.extension_var,
                                   font=('Segoe UI', 10), width=50)
        extension_entry.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 10))
        
        ttk.Label(filter_frame, text="(e.g., .py,.txt,.pdf or leave empty for all)",
                 font=('Segoe UI', 8),
                 foreground=self.colors['secondary']).pack(side=tk.LEFT)
        
        # Options section
        options_section = tk.Frame(config_card, bg=self.colors['card_bg'])
        options_section.pack(fill=tk.X)
        
        ttk.Label(options_section, text="⚙️ Scan Options", 
                 style='Heading.TLabel').pack(anchor=tk.W)
        
        options_grid = tk.Frame(options_section, bg=self.colors['card_bg'])
        options_grid.pack(fill=tk.X, pady=(5, 0))
        
        # Left column
        left_options = tk.Frame(options_grid, bg=self.colors['card_bg'])
        left_options.pack(side=tk.LEFT, fill=tk.X, expand=True)
        
        self.include_hidden = tk.BooleanVar()
        ttk.Checkbutton(left_options, text="Include hidden files/folders", 
                       variable=self.include_hidden).pack(anchor=tk.W, pady=2)
        
        self.include_size = tk.BooleanVar(value=True)
        ttk.Checkbutton(left_options, text="Include file sizes", 
                       variable=self.include_size).pack(anchor=tk.W, pady=2)
        
        # Follow symlinks option
        self.follow_symlinks = tk.BooleanVar()
        ttk.Checkbutton(left_options, text="Follow symbolic links (may cause loops)", 
                       variable=self.follow_symlinks).pack(anchor=tk.W, pady=2)
        
        # Right column
        right_options = tk.Frame(options_grid, bg=self.colors['card_bg'])
        right_options.pack(side=tk.RIGHT, fill=tk.X, expand=True)
        
        depth_frame = tk.Frame(right_options, bg=self.colors['card_bg'])
        depth_frame.pack(anchor=tk.W, pady=2)
        
        ttk.Label(depth_frame, text="Max depth:").pack(side=tk.LEFT)
        self.max_depth = tk.IntVar(value=10)
        depth_spin = ttk.Spinbox(depth_frame, from_=1, to=50, textvariable=self.max_depth, 
                                width=8)
        depth_spin.pack(side=tk.LEFT, padx=(10, 0))
        
        # File count limit
        limit_frame = tk.Frame(right_options, bg=self.colors['card_bg'])
        limit_frame.pack(anchor=tk.W, pady=2)
        
        ttk.Label(limit_frame, text="Max files (0=unlimited):").pack(side=tk.LEFT)
        self.max_files = tk.IntVar(value=0)
        limit_spin = ttk.Spinbox(limit_frame, from_=0, to=1000000, textvariable=self.max_files,
                                width=8)
        limit_spin.pack(side=tk.LEFT, padx=(10, 0))
        
        # Control panel
        control_card = ttk.Frame(main_container, style='Card.TFrame', padding=15)
        control_card.pack(fill=tk.X, pady=(0, 15))
        
        control_frame = tk.Frame(control_card, bg=self.colors['card_bg'])
        control_frame.pack(fill=tk.X)
        
        # Left side - Scan button
        scan_frame = tk.Frame(control_frame, bg=self.colors['card_bg'])
        scan_frame.pack(side=tk.LEFT)
        
        self.scan_btn = ttk.Button(scan_frame, text="🚀 Start Scan", 
                                  command=self.toggle_scan, style='Primary.TButton')
        self.scan_btn.pack(side=tk.LEFT, padx=(0, 20))
        
        # Right side - Export buttons
        export_frame = tk.Frame(control_frame, bg=self.colors['card_bg'])
        export_frame.pack(side=tk.RIGHT)
        
        ttk.Label(export_frame, text="Export:", font=('Segoe UI', 9, 'bold')).pack(side=tk.LEFT, padx=(0, 10))
        
        self.export_json_btn = ttk.Button(export_frame, text="JSON", 
                                         command=self.export_json, state='disabled')
        self.export_json_btn.pack(side=tk.LEFT, padx=2)
        
        self.export_csv_btn = ttk.Button(export_frame, text="CSV", 
                                        command=self.export_csv, state='disabled')
        self.export_csv_btn.pack(side=tk.LEFT, padx=2)
        
        self.export_txt_btn = ttk.Button(export_frame, text="Tree View (TXT)", 
                                        command=self.export_tree, state='disabled')
        self.export_txt_btn.pack(side=tk.LEFT, padx=2)
        
        # Progress section
        progress_card = ttk.Frame(main_container, style='Card.TFrame', padding=15)
        progress_card.pack(fill=tk.X, pady=(0, 15))
        
        self.progress_var = tk.StringVar(value="Ready to scan")
        progress_label = ttk.Label(progress_card, textvariable=self.progress_var,
                                  font=('Segoe UI', 10))
        progress_label.pack(pady=(0, 10))
        
        self.progress_bar = ttk.Progressbar(progress_card, mode='indeterminate')
        self.progress_bar.pack(fill=tk.X)
        
        # Search section
        search_card = ttk.Frame(main_container, style='Card.TFrame', padding=15)
        search_card.pack(fill=tk.X, pady=(0, 15))
        
        search_frame = tk.Frame(search_card, bg=self.colors['card_bg'])
        search_frame.pack(fill=tk.X)
        
        ttk.Label(search_frame, text="🔎 Search Results:", 
                 font=('Segoe UI', 9, 'bold')).pack(side=tk.LEFT, padx=(0, 10))
        
        self.search_var = tk.StringVar()
        self.search_entry = ttk.Entry(search_frame, textvariable=self.search_var,
                                     font=('Segoe UI', 10), width=40)
        self.search_entry.pack(side=tk.LEFT, padx=(0, 10))
        
        self.search_btn = ttk.Button(search_frame, text="Search", 
                                    command=self.search_results, state='disabled')
        self.search_btn.pack(side=tk.LEFT, padx=2)
        
        self.clear_search_btn = ttk.Button(search_frame, text="Clear", 
                                          command=self.clear_search, state='disabled')
        self.clear_search_btn.pack(side=tk.LEFT, padx=2)
        
        self.search_status_var = tk.StringVar()
        ttk.Label(search_frame, textvariable=self.search_status_var,
                 font=('Segoe UI', 9),
                 foreground=self.colors['secondary']).pack(side=tk.LEFT, padx=(10, 0))
        
        # Results section
        results_card = ttk.Frame(main_container, style='Card.TFrame', padding=15)
        results_card.pack(fill=tk.BOTH, expand=True)
        
        # Store reference to results card for later use
        self.results_card = results_card
        self.results_parent = main_container
        
        # Results header with pop-out button
        results_header = tk.Frame(results_card, bg=self.colors['card_bg'])
        results_header.pack(fill=tk.X, pady=(0, 10))
        
        ttk.Label(results_header, text="📊 Scan Results", 
                 style='Heading.TLabel').pack(side=tk.LEFT)
        
        self.popout_btn = ttk.Button(results_header, text="⤢ Pop Out", 
                                     command=self.toggle_popout,
                                     style='Primary.TButton',
                                     width=12)
        self.popout_btn.pack(side=tk.RIGHT)
        
        # Create text widget with context menu
        self.setup_context_menu()
        self.results_text = self.create_results_text(results_card)
        
        # Bind Enter key to search
        self.search_entry.bind('<Return>', lambda e: self.search_results())
        
    def setup_context_menu(self):
        """Setup right-click context menu for copying paths"""
        self.context_menu = tk.Menu(self.root, tearoff=0)
        self.context_menu.add_command(label="Copy Path", command=self.copy_path)
        self.context_menu.add_command(label="Copy Line", command=self.copy_line)
        
    def create_results_text(self, parent):
        """Create a read-only results box (used by the main and popped out views)"""
        text_widget = scrolledtext.ScrolledText(parent, 
                                                wrap=tk.NONE,
                                                font=('Consolas', 9),
                                                bg=self.colors['results_bg'],
                                                fg=self.colors['results_fg'],
                                                state='disabled')
        
        # Lines are not wrapped, so long paths need a sideways scrollbar
        h_scroll = ttk.Scrollbar(parent, orient=tk.HORIZONTAL, command=text_widget.xview)
        text_widget.configure(xscrollcommand=h_scroll.set)
        h_scroll.pack(side=tk.BOTTOM, fill=tk.X)
        text_widget.pack(fill=tk.BOTH, expand=True)
        
        text_widget.tag_configure('highlight', background='#d4a017', foreground='#1a1a1a')
        text_widget.tag_configure('current_match', background='#8a3b12', foreground='#ffffff')
        
        # Keep Ctrl+C working in the read-only box
        text_widget.bind('<Button-1>', lambda e: text_widget.focus_set())
        text_widget.bind('<Button-3>', self.show_context_menu)
        if sys.platform == 'darwin':
            text_widget.bind('<Button-2>', self.show_context_menu)
        return text_widget
    
    def set_results(self, text_widget, content):
        """Replace everything in a read-only results box"""
        text_widget.configure(state='normal')
        text_widget.delete('1.0', tk.END)
        text_widget.insert('1.0', content)
        text_widget.configure(state='disabled')
        
    def show_context_menu(self, event):
        """Show context menu on right-click"""
        # Work on the line that was clicked, not the last cursor position
        event.widget.mark_set('insert', f'@{event.x},{event.y}')
        try:
            self.context_menu.tk_popup(event.x_root, event.y_root)
        finally:
            self.context_menu.grab_release()
    
    def copy_path(self):
        """Copy the file path from the current line"""
        try:
            text_widget = self.get_active_text_widget()
            line_number = int(text_widget.index('insert').split('.')[0])
            path = self.line_paths.get(line_number)
            if path:
                self.root.clipboard_clear()
                self.root.clipboard_append(path)
                self.search_status_var.set(f"✓ Path copied: {path}")
                self.root.after(3000, lambda: self.search_status_var.set(""))
            else:
                self.search_status_var.set("⚠ No file or folder on that line")
        except Exception as e:
            self.search_status_var.set(f"⚠ Error copying path: {str(e)}")
    
    def copy_line(self):
        """Copy the entire current line"""
        try:
            text_widget = self.get_active_text_widget()
            current_line = text_widget.get('insert linestart', 'insert lineend')
            self.root.clipboard_clear()
            self.root.clipboard_append(current_line)
            self.search_status_var.set("✓ Line copied to clipboard")
            self.root.after(3000, lambda: self.search_status_var.set(""))
        except Exception as e:
            self.search_status_var.set(f"⚠ Error copying line: {str(e)}")
    
    def search_results(self):
        """Search the results. Searching the same text again moves to the next match"""
        search_term = self.search_var.get().strip()
        if not search_term:
            return
        
        text_widget = self.get_active_text_widget()
        
        if self.last_search and self.last_search[0] == search_term.lower():
            _, matches, current = self.last_search
            current = (current + 1) % len(matches)
        else:
            # New search: find and highlight every match
            text_widget.tag_remove('highlight', '1.0', tk.END)
            matches = []
            start_pos = '1.0'
            while True:
                pos = text_widget.search(search_term, start_pos, tk.END, nocase=True)
                if not pos:
                    break
                end_pos = f"{pos}+{len(search_term)}c"
                text_widget.tag_add('highlight', pos, end_pos)
                matches.append(pos)
                start_pos = end_pos
            current = 0
        
        text_widget.tag_remove('current_match', '1.0', tk.END)
        if not matches:
            self.last_search = None
            self.search_status_var.set("No matches found")
            return
        
        self.last_search = (search_term.lower(), matches, current)
        text_widget.tag_add('current_match', matches[current],
                            f"{matches[current]}+{len(search_term)}c")
        text_widget.see(matches[current])
        self.search_status_var.set(f"Match {current + 1} of {len(matches)}")
    
    def clear_search(self):
        """Clear search highlighting"""
        text_widget = self.get_active_text_widget()
        text_widget.tag_remove('highlight', '1.0', tk.END)
        text_widget.tag_remove('current_match', '1.0', tk.END)
        self.last_search = None
        self.search_var.set("")
        self.search_status_var.set("")
        
    def toggle_theme(self):
        """Toggle between light and dark mode"""
        self.is_dark_mode = not self.is_dark_mode
        
        if self.is_dark_mode:
            self.colors = self.dark_colors.copy()
            self.theme_toggle_btn.config(text="Light Mode")
        else:
            self.colors = self.light_colors.copy()
            self.theme_toggle_btn.config(text="Dark Mode")
        
        self.apply_theme()
    
    def toggle_popout(self):
        """Toggle results panel between popped out and docked"""
        if self.is_popped_out:
            self.dock_results()
        else:
            self.popout_results()
    
    def popout_results(self):
        """Pop out results into a separate window"""
        if self.is_popped_out:
            return
        
        # Create new window
        self.popout_window = tk.Toplevel(self.root)
        self.popout_window.title("TreeViewer - Scan Results")
        self.popout_window.geometry("1000x700")
        self.popout_window.configure(bg=self.colors['bg'])
        
        # Handle window close
        self.popout_window.protocol("WM_DELETE_WINDOW", self.dock_results)
        
        # Create container for results in popout window
        popout_container = tk.Frame(self.popout_window, bg=self.colors['bg'])
        popout_container.pack(fill=tk.BOTH, expand=True, padx=20, pady=20)
        
        # Create new results card in popout window
        popout_results_card = ttk.Frame(popout_container, style='Card.TFrame', padding=15)
        popout_results_card.pack(fill=tk.BOTH, expand=True)
        
        # Results header
        results_header = tk.Frame(popout_results_card, bg=self.colors['card_bg'])
        results_header.pack(fill=tk.X, pady=(0, 10))
        
        ttk.Label(results_header, text="📊 Scan Results", 
                 style='Heading.TLabel').pack(side=tk.LEFT)
        
        dock_btn = ttk.Button(results_header, text="⤓ Dock Back", 
                             command=self.dock_results,
                             style='Primary.TButton',
                             width=12)
        dock_btn.pack(side=tk.RIGHT)
        
        # Create new text widget in popout and copy the results across
        self.popout_text = self.create_results_text(popout_results_card)
        self.copy_results(self.results_text, self.popout_text)
        
        # Hide main results card
        self.results_card.pack_forget()
        
        # Update button text in main window
        self.popout_btn.config(text="⤓ Dock Back")
        self.is_popped_out = True
        
        # Store reference to popout card
        self.popout_results_card = popout_results_card
        
        # Apply theme to popout window
        self.apply_theme_to_window(self.popout_window)
    
    def copy_results(self, source, target):
        """Copy the text and search highlights from one results box to the other"""
        self.set_results(target, source.get('1.0', 'end-1c'))
        for tag in ('highlight', 'current_match'):
            ranges = source.tag_ranges(tag)     # start, end, start, end, ...
            for start, end in zip(ranges[::2], ranges[1::2]):
                target.tag_add(tag, start, end)
    
    def dock_results(self):
        """Dock results back into main window"""
        if not self.is_popped_out:
            return
        
        # Copy content from popout back to main results if popout exists
        if self.popout_window and hasattr(self, 'popout_text'):
            self.copy_results(self.popout_text, self.results_text)
        
        # Show main results card again
        self.results_card.pack(fill=tk.BOTH, expand=True)
        
        # Close popout window
        if self.popout_window:
            self.popout_window.destroy()
            self.popout_window = None
        
        # Update button text
        self.popout_btn.config(text="⤢ Pop Out")
        self.is_popped_out = False
    
    def apply_theme_to_window(self, window):
        """Apply current theme to a specific window"""
        def update_widget(widget, on_card):
            widget_class = widget.winfo_class()
            on_card = on_card or widget_class == 'TFrame'   # every ttk frame here is a card
            background = self.colors['card_bg'] if on_card else self.colors['bg']
            
            if widget_class == 'Frame':
                widget.configure(bg=background)
            elif widget_class == 'Label':
                widget.configure(bg=background, fg=self.colors['text'])
            elif widget_class == 'TLabel':
                widget.configure(background=background)
            
            # Recursively update children
            for child in widget.winfo_children():
                update_widget(child, on_card)
        
        update_widget(window, False)
    
    def apply_theme(self):
        """Apply the current theme to all widgets"""
        self.root.configure(bg=self.colors['bg'])
        self.configure_styles()
        self.apply_theme_to_window(self.root)       # includes the popped out window
        
        text_widgets = [self.results_text]
        if self.is_popped_out and self.popout_window:
            self.popout_window.configure(bg=self.colors['bg'])
            text_widgets.append(self.popout_text)
        
        for text_widget in text_widgets:
            text_widget.configure(
                bg=self.colors['results_bg'],
                fg=self.colors['results_fg'],
                insertbackground=self.colors['text']  # cursor color
            )
    
    def browse_directory(self):
        directory = filedialog.askdirectory(title="Select Directory to Map")
        if directory:
            self.path_var.set(directory)
    
    def add_exclusion_field(self):
        """Add a new exclusion entry field"""
        exclusion_frame = tk.Frame(self.exclusions_container, bg=self.colors['card_bg'])
        exclusion_frame.pack(fill=tk.X, pady=(0, 5))
        
        exclusion_var = tk.StringVar()
        exclusion_entry = ttk.Entry(exclusion_frame, textvariable=exclusion_var,
                                   font=('Segoe UI', 10))
        exclusion_entry.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 5))
        
        browse_btn = ttk.Button(exclusion_frame, text="Browse", 
                               command=lambda: self.browse_exclusion(exclusion_var))
        browse_btn.pack(side=tk.LEFT, padx=(0, 5))
        
        remove_btn = ttk.Button(exclusion_frame, text="✖", 
                               command=lambda: self.remove_exclusion_field(exclusion_frame, exclusion_var),
                               width=3)
        remove_btn.pack(side=tk.LEFT)
        
        # Store reference to this exclusion entry
        self.exclusion_entries.append({
            'frame': exclusion_frame,
            'var': exclusion_var,
            'entry': exclusion_entry,
            'browse_btn': browse_btn,
            'remove_btn': remove_btn
        })
    
    def remove_exclusion_field(self, frame, var):
        """Remove an exclusion entry field"""
        # Remove from list
        self.exclusion_entries = [e for e in self.exclusion_entries if e['var'] != var]
        # Destroy the frame
        frame.destroy()
    
    def browse_exclusion(self, var):
        """Browse for a directory to exclude"""
        directory = filedialog.askdirectory(title="Select Subfolder to Exclude")
        if directory:
            var.set(directory)
    
    def toggle_scan(self):
        """Start a scan, or stop the one that is running"""
        if self.is_scanning:
            self.stop_requested.set()
            self.progress_var.set("Stopping...")
        else:
            self.start_scan()
    
    def start_scan(self):
        root_path = self.path_var.get().strip()
        
        if not root_path:
            messagebox.showwarning("No Directory", "Please select a directory to scan.")
            return
        
        if not os.path.exists(root_path):
            messagebox.showerror("Invalid Path", "The selected directory does not exist.")
            return
        
        if not os.path.isdir(root_path):
            messagebox.showerror("Invalid Path", "The selected path is not a directory.")
            return
        
        try:
            max_depth = max(1, self.max_depth.get())
            max_files = max(0, self.max_files.get())
        except (tk.TclError, ValueError):
            messagebox.showerror("Invalid Number", "Max depth and max files must be whole numbers.")
            return
        
        # Warn that a file limit can cut the results short
        if max_files > 0:
            response = messagebox.askyesno(
                "File Limit Set",
                f"Scan will stop after {max_files:,} files.\n\n"
                f"This may result in incomplete results for large directories.\n\n"
                f"Continue?"
            )
            if not response:
                return
        
        # Read every option now, so the scan thread never touches the window
        extensions = [ext.strip().lstrip('*') for ext in self.extension_var.get().split(',')]
        options = {
            'root_path': os.path.abspath(root_path),
            'exclusions': [entry['var'].get().strip() for entry in self.exclusion_entries
                           if entry['var'].get().strip()],
            'extensions': [ext if ext.startswith('.') else f'.{ext}' for ext in extensions if ext],
            'include_hidden': self.include_hidden.get(),
            'include_size': self.include_size.get(),
            'follow_symlinks': self.follow_symlinks.get(),
            'max_depth': max_depth,
            'max_files': max_files
        }
        self.scan_data = {
            'root_path': options['root_path'],
            'scan_time': datetime.now().isoformat(),
            'excluded_folders': options['exclusions'],
            'extension_filter': options['extensions'],
            'sizes_included': options['include_size'],
            'structure': {},
            'summary': {
                'total_files': 0,
                'total_folders': 0,
                'total_size': 0,
                'excluded_items': 0,
                'symlinks_found': 0,
                'symlinks_followed': 0,
                'unreadable_items': 0,
                'depth_limited_folders': 0,
                'limit_reached': False,
                'stopped': False
            }
        }
        
        # Disable controls during scan
        self.scan_btn.config(text="⏹ Stop Scan")
        self.export_json_btn.config(state='disabled')
        self.export_csv_btn.config(state='disabled')
        self.export_txt_btn.config(state='disabled')
        self.search_btn.config(state='disabled')
        self.clear_search_btn.config(state='disabled')
        
        self.is_scanning = True
        self.progress_var.set("Scanning directory structure...")
        self.progress_bar.start()
        
        self.line_paths = {}
        self.last_search = None
        self.search_status_var.set("")
        self.set_results(self.get_active_text_widget(), "Scanning in progress...\n")
        
        # Start scan in separate thread
        self.scan_failure = None
        self.stop_requested.clear()
        self.scan_thread = threading.Thread(target=self.perform_scan, args=(options,), daemon=True)
        self.scan_thread.start()
        self.check_scan_progress()
    
    def check_scan_progress(self):
        """Update the live count until the scan thread ends, then show the outcome"""
        if self.scan_thread.is_alive():
            if not self.stop_requested.is_set():
                summary = self.scan_data['summary']
                self.progress_var.set(f"Scanning... {summary['total_files']:,} files, "
                                      f"{summary['total_folders']:,} folders so far")
            self.root.after(200, self.check_scan_progress)
        elif self.scan_failure:
            self.scan_error(self.scan_failure)
        else:
            self.scan_complete()
    
    def perform_scan(self, options):
        """Walk the folder and fill in self.scan_data. Runs in its own thread"""
        root_path = options['root_path']
        summary = self.scan_data['summary']
        max_files = options['max_files']
        extension_filter = tuple(ext.lower() for ext in options['extensions'])
        followed_links = set()      # real folders already reached through a link
        
        def normalize(path):
            return os.path.normcase(os.path.normpath(path))
        
        # An exclusion can be a folder name (node_modules), a path inside the
        # scanned folder (src/build) or a full path
        excluded_names = set()
        excluded_paths = set()
        for exclusion in options['exclusions']:
            folder = os.path.normpath(exclusion)
            if not os.path.isabs(folder) and os.sep not in folder:
                excluded_names.add(os.path.normcase(folder))
            else:
                excluded_paths.add(normalize(os.path.join(root_path, folder)))
        
        def is_excluded(entry):
            return (os.path.normcase(entry.name) in excluded_names
                    or normalize(entry.path) in excluded_paths)
        
        def is_hidden(entry):
            if entry.name.startswith('.'):
                return True
            if os.name == 'nt':
                attributes = entry.stat(follow_symlinks=False).st_file_attributes
                return bool(attributes & stat.FILE_ATTRIBUTE_HIDDEN)
            return False
        
        def is_link(entry):
            # Windows junctions behave like links (is_junction needs Python 3.12+)
            is_junction = getattr(entry, 'is_junction', None)
            return entry.is_symlink() or bool(is_junction and is_junction())
        
        def matches_extension(filename):
            """Check if file matches extension filter"""
            return not extension_filter or filename.lower().endswith(extension_filter)
        
        def limit_reached():
            if max_files > 0 and summary['total_files'] >= max_files:
                summary['limit_reached'] = True
                return True
            return False
        
        def describe_error(error):
            if isinstance(error, PermissionError):
                return 'Permission denied'
            return error.strerror or str(error)
        
        def add_file(entry, current_dict, link):
            file_info = {'type': 'file', 'path': entry.path}
            if link:
                file_info['symlink'] = True
                file_info['target'] = os.readlink(entry.path)
            if options['include_size']:
                try:
                    file_info['size'] = entry.stat().st_size
                except OSError:
                    file_info['size'] = 0
                summary['total_size'] += file_info['size']
            
            if link and not options['follow_symlinks']:
                current_dict[f"{entry.name} 🔗"] = file_info
            else:
                current_dict[entry.name] = file_info
                summary['symlinks_followed'] += link
            summary['total_files'] += 1
        
        def add_folder(entry, current_dict, link, depth, real_path, parents):
            folder_info = {'type': 'folder', 'path': entry.path}
            if link:
                folder_info['symlink'] = True
                folder_info['target'] = os.readlink(entry.path)
                
                if not options['follow_symlinks']:
                    # Mark as symlink but don't follow
                    current_dict[f"{entry.name} 🔗"] = folder_info
                    summary['total_folders'] += 1
                    return
                
                # Follow the link, unless it loops back or repeats a folder
                real_path = os.path.realpath(entry.path)
                if real_path in parents or real_path in followed_links:
                    current_dict[f"{entry.name} 🔗🔄"] = {
                        'type': 'error',
                        'path': entry.path,
                        'error': 'Circular symlink' if real_path in parents else 'Already scanned',
                        'symlink': True,
                        'target': folder_info['target']
                    }
                    return
                followed_links.add(real_path)
                summary['symlinks_followed'] += 1
            
            folder_info['children'] = {}
            current_dict[entry.name] = folder_info
            summary['total_folders'] += 1
            
            if depth >= options['max_depth']:
                folder_info['depth_limited'] = True
                summary['depth_limited_folders'] += 1
                return
            try:
                scan_folder(entry.path, folder_info['children'], depth + 1, real_path, parents)
            except OSError as error:
                # Say so, instead of showing the folder as empty
                folder_info['error'] = describe_error(error)
                summary['unreadable_items'] += 1
        
        def scan_folder(directory, current_dict, depth, real_path, parents):
            """Add everything in one folder. Depth 1 is the top level"""
            parents = parents | {real_path}
            with os.scandir(directory) as listing:
                entries = sorted(listing, key=lambda entry: entry.name)
            
            for entry in entries:
                if self.stop_requested.is_set():
                    raise ScanStopped
                if limit_reached():
                    return
                try:
                    if not options['include_hidden'] and is_hidden(entry):
                        continue
                    link = is_link(entry)
                    if entry.is_dir() or (link and os.path.isdir(entry.path)):
                        if is_excluded(entry):
                            summary['excluded_items'] += 1
                            continue
                        summary['symlinks_found'] += link
                        add_folder(entry, current_dict, link, depth,
                                   os.path.join(real_path, entry.name), parents)
                    elif matches_extension(entry.name):
                        summary['symlinks_found'] += link
                        add_file(entry, current_dict, link)
                except OSError as error:
                    current_dict[entry.name] = {
                        'type': 'error',
                        'path': entry.path,
                        'error': describe_error(error)
                    }
                    summary['unreadable_items'] += 1
        
        try:
            scan_folder(root_path, self.scan_data['structure'], 1,
                        os.path.realpath(root_path), frozenset())
        except ScanStopped:
            summary['stopped'] = True
        except Exception as error:
            self.scan_failure = str(error)
    
    def scan_complete(self):
        self.is_scanning = False
        self.scan_btn.config(text="🚀 Start Scan")
        self.progress_bar.stop()
        
        # Enable export and search buttons
        self.export_json_btn.config(state='normal')
        self.export_csv_btn.config(state='normal')
        self.export_txt_btn.config(state='normal')
        self.search_btn.config(state='normal')
        self.clear_search_btn.config(state='normal')
        
        # Display results
        summary = self.scan_data['summary']
        excluded_text = f", {summary['excluded_items']} excluded" if summary['excluded_items'] > 0 else ""
        limit_text = " (LIMIT REACHED)" if summary.get('limit_reached', False) else ""
        unreadable_text = f", {summary['unreadable_items']:,} could not be read" if summary['unreadable_items'] > 0 else ""
        outcome = "⏹ Scan stopped" if summary['stopped'] else "✅ Scan complete"
        
        progress_msg = f"{outcome}: {summary['total_files']:,} files, {summary['total_folders']:,} folders{excluded_text}{unreadable_text}{limit_text}"
        
        if summary['symlinks_found'] > 0:
            progress_msg += f" | {summary['symlinks_found']} symlinks found"
            if summary['symlinks_followed'] > 0:
                progress_msg += f" ({summary['symlinks_followed']} followed)"
        
        self.progress_var.set(progress_msg)
        
        # Show tree view in results
        self.display_tree()
    
    def scan_error(self, error_msg):
        self.is_scanning = False
        self.scan_btn.config(text="🚀 Start Scan")
        self.progress_bar.stop()
        self.progress_var.set("❌ Scan failed")
        self.set_results(self.get_active_text_widget(), f"Scan failed: {error_msg}\n")
        messagebox.showerror("Scan Error", f"Error during scan: {error_msg}")
    
    def get_active_text_widget(self):
        """Get the currently active text widget (main or popout)"""
        if self.is_popped_out and hasattr(self, 'popout_text'):
            return self.popout_text
        return self.results_text
    
    def display_tree(self):
        # Header
        root_path = self.scan_data['root_path']
        summary = self.scan_data['summary']
        size_str = self.format_size(summary['total_size']) if self.scan_data['sizes_included'] else "Size not calculated"
        
        header = f"""📂 DIRECTORY MAP
═════════════════════════════════════════════════════════════════════════════════

📁 Root Directory: {root_path}
⏰ Scan Time: {self.scan_data['scan_time'].split('T')[0]} {self.scan_data['scan_time'].split('T')[1][:8]}
📄 Total Files: {summary['total_files']:,}
📁 Total Folders: {summary['total_folders']:,}
💾 Total Size: {size_str}"""

        if summary['excluded_items'] > 0:
            header += f"\n🚫 Excluded Items: {summary['excluded_items']:,}"
        
        if summary['stopped']:
            header += "\n⏹ SCAN STOPPED - Results are incomplete"
        
        if summary['unreadable_items'] > 0:
            header += f"\n❌ Could Not Read: {summary['unreadable_items']:,}"
        
        if summary['depth_limited_folders'] > 0:
            header += f"\n⚠️  MAX DEPTH REACHED - {summary['depth_limited_folders']:,} folder(s) not opened"
        
        if summary.get('limit_reached', False):
            header += "\n⚠️  FILE LIMIT REACHED - Results may be incomplete"
        
        if summary['symlinks_found'] > 0:
            header += f"\n🔗 Symbolic Links: {summary['symlinks_found']:,}"
            if summary['symlinks_followed'] > 0:
                header += f" ({summary['symlinks_followed']:,} followed)"
        
        if self.scan_data.get('extension_filter'):
            header += f"\n🔍 Extension Filter: {', '.join(self.scan_data['extension_filter'])}"
        
        if self.scan_data['excluded_folders']:
            header += "\n\n🚫 EXCLUDED FOLDERS:\n"
            for folder in self.scan_data['excluded_folders']:
                header += f"   • {folder}\n"
        
        header += "\n" + "═" * 85 + "\n\n"
        
        # Build every line first, then insert once (much faster on big folders)
        lines = []
        first_line = header.count("\n") + 1
        self.line_paths = {}
        
        def add_line(text, info):
            self.line_paths[first_line + len(lines)] = info['path']
            lines.append(text.replace("\n", " "))
        
        # Tree structure
        def print_tree(structure, prefix=""):
            items = list(structure.items())
            for i, (name, info) in enumerate(items):
                is_last_item = i == len(items) - 1
                current_prefix = "└── " if is_last_item else "├── "
                
                if info['type'] == 'folder':
                    note = ""
                    if 'error' in info:
                        note = f" ❌ {info['error']}"
                    elif info.get('depth_limited'):
                        note = " (not opened: max depth)"
                    add_line(f"{prefix}{current_prefix}📁 {name}/{note}", info)
                    extension = "    " if is_last_item else "│   "
                    if 'children' in info:
                        print_tree(info['children'], prefix + extension)
                elif info['type'] == 'file':
                    size_info = ""
                    if 'size' in info:
                        size_info = f" ({self.format_size(info['size'])})"
                    add_line(f"{prefix}{current_prefix}📄 {name}{size_info}", info)
                else:  # error
                    add_line(f"{prefix}{current_prefix}❌ {name} ({info['error']})", info)
        
        print_tree(self.scan_data['structure'])
        self.set_results(self.get_active_text_widget(), header + "\n".join(lines) + "\n")
    
    def format_size(self, size_bytes):
        if size_bytes < 1024:
            return f"{size_bytes} B"
        size_names = ["B", "KB", "MB", "GB", "TB"]
        i = 0
        while size_bytes >= 1024 and i < len(size_names) - 1:
            size_bytes /= 1024
            i += 1
        return f"{size_bytes:.1f} {size_names[i]}"
    
    def export_json(self):
        filename = filedialog.asksaveasfilename(
            defaultextension=".json",
            filetypes=[("JSON files", "*.json")],
            title="Export as JSON"
        )
        if filename:
            try:
                with open(filename, 'w', encoding='utf-8', errors='backslashreplace') as f:
                    json.dump(self.scan_data, f, indent=2, ensure_ascii=False)
                messagebox.showinfo("Success", f"Data exported to {filename}")
            except Exception as e:
                messagebox.showerror("Error", f"Failed to export: {str(e)}")
    
    @staticmethod
    def csv_safe(value):
        """Stop spreadsheet apps from running a file name as a formula (CSV injection)"""
        if isinstance(value, str) and value.startswith(('=', '+', '-', '@', '\t', '\r')):
            return "'" + value
        return value
    
    def export_csv(self):
        filename = filedialog.asksaveasfilename(
            defaultextension=".csv",
            filetypes=[("CSV files", "*.csv")],
            title="Export as CSV"
        )
        if filename:
            try:
                # utf-8-sig lets Excel read accents and symbols correctly
                with open(filename, 'w', newline='', encoding='utf-8-sig', errors='backslashreplace') as f:
                    writer = csv.writer(f)
                    writer.writerow(['Path', 'Name', 'Type', 'Size', 'Parent Directory', 'Status', 'Symlink', 'Target', 'Size (Bytes)'])
                    
                    def write_items(structure, parent_path=""):
                        for name, info in structure.items():
                            path = info.get('path', '')
                            item_type = info.get('type', '')
                            size_bytes = info.get('size', '')
                            size = self.format_size(size_bytes) if size_bytes != '' else ''
                            
                            status = info.get('error', 'Normal')
                            if info.get('depth_limited'):
                                status = 'Not opened (max depth)'
                            
                            is_symlink = 'Yes' if info.get('symlink', False) else 'No'
                            target = info.get('target', '')
                            
                            row = [path, name, item_type, size, parent_path, status, is_symlink, target, size_bytes]
                            writer.writerow([self.csv_safe(value) for value in row])
                            
                            if item_type == 'folder' and 'children' in info:
                                write_items(info['children'], path)
                    
                    write_items(self.scan_data['structure'])
                
                messagebox.showinfo("Success", f"Data exported to {filename}")
            except Exception as e:
                messagebox.showerror("Error", f"Failed to export: {str(e)}")
    
    def export_tree(self):
        filename = filedialog.asksaveasfilename(
            defaultextension=".txt",
            filetypes=[("Text files", "*.txt")],
            title="Export Tree View"
        )
        if filename:
            try:
                with open(filename, 'w', encoding='utf-8', errors='backslashreplace') as f:
                    content = self.get_active_text_widget().get('1.0', 'end-1c')
                    f.write(content)
                messagebox.showinfo("Success", f"Tree view exported to {filename}")
            except Exception as e:
                messagebox.showerror("Error", f"Failed to export: {str(e)}")
    
    def run(self):
        self.root.mainloop()


if __name__ == "__main__":
    app = DirectoryMapper()
    app.run()
